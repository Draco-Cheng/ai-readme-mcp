/**
 * get_rules_for_diff and the pieces under it: rule splitting, stale-reference
 * detection, dot-directory discovery, and the narrowed STOP/init prompt.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { parseRules } from '../../src/core/rules.js';
import { extractReferences, findStaleReferences, listProjectPaths } from '../../src/core/references.js';
import { collectDiffRules, formatDiffRules } from '../../src/core/diffRules.js';
import { AIReadmeScanner, DEFAULT_EXCLUDE_PATTERNS } from '../../src/core/scanner.js';
import { getContextForFile } from '../../src/tools/getContext.js';

// Per-file temp dir: test files run in parallel, a shared dir races on cleanup.
const ROOT = join(process.cwd(), 'tests', 'temp-diff-rules');

async function put(rel: string, content: string) {
  const full = join(ROOT, rel);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content, 'utf-8');
}

describe('parseRules', () => {
  it('one top-level bullet is one rule, with its continuation lines', () => {
    const rules = parseRules(
      ['# Title', '', '## SSR', '- first rule', '  continued here', '  - nested detail', '- second rule'].join('\n')
    );
    assert.strictEqual(rules.length, 2);
    assert.deepStrictEqual(
      rules.map((r) => [r.line, r.section]),
      [
        [4, 'SSR'],
        [7, 'SSR'],
      ]
    );
    assert.match(rules[0]!.text, /continued here\n {2}- nested detail$/);
  });

  it('keeps prose paragraphs as rules and the H1 is not a section', () => {
    const rules = parseRules('# App\n\nLayers span features by design, do NOT regroup.\nSecond line.\n\n- bullet');
    assert.strictEqual(rules.length, 2);
    assert.strictEqual(rules[0]!.section, '');
    assert.match(rules[0]!.text, /do NOT regroup\.\nSecond line\.$/);
  });

  it('a fenced block never starts a heading or a bullet', () => {
    const rules = parseRules('## A\n- rule\n```\n# not a heading\n- not a bullet\n```\n- next');
    assert.strictEqual(rules.length, 2);
    assert.match(rules[0]!.text, /# not a heading/);
    assert.strictEqual(rules[1]!.section, 'A');
  });

  it('a blank line ends a paragraph but an indented line still continues a bullet', () => {
    const rules = parseRules('- bullet\n\n  lazy continuation\npara one\n\npara two');
    assert.deepStrictEqual(
      rules.map((r) => r.line),
      [1, 4, 6]
    );
    assert.match(rules[0]!.text, /lazy continuation/);
  });
});

describe('extractReferences', () => {
  it('takes slash paths with an extension, directories, and See pointers', () => {
    const refs = extractReferences(
      'Use `shared/page-range.ts` and `pages/checkout/`. See docs/deploy.md.\n`./doc/steps.md` too'
    ).map((r) => r.reference);
    assert.deepStrictEqual(refs, ['shared/page-range.ts', 'pages/checkout/', 'docs/deploy.md', 'doc/steps.md']);
  });

  it('skips rename notes and one-segment directories', () => {
    const refs = extractReferences('`models/chat.py` became `chat/chat_models.py`\npaperwork is `order/`');
    assert.deepStrictEqual(refs, []);
  });

  it('skips globs, placeholders, routes, aliases, MIME types and code blocks', () => {
    const refs = extractReferences(
      '`@app/*` `src/app/*` `/api` `text/html` `?tags=<slug>` `x.component.ts` `apps/backend`\n```\nsee `a/b.ts`\n```'
    );
    assert.deepStrictEqual(refs, []);
  });
});

describe('dot-directories and diff rules', () => {
  before(async () => {
    await rm(ROOT, { recursive: true, force: true });
    await put('AI_README.md', '# Root\n\n## Conventions\n- comments in English\n');
    await put(
      'apps/web/AI_README.md',
      '# Web\n\n## Imports\n- use `@app/*`, never `../../`\n- `shared/page-range.ts` is duplicated in admin\n- See docs/missing.md for history\n'
    );
    await put('apps/web/src/app/shared/page-range.ts', 'export const X = 1;\n');
    await put('apps/api/AI_README.md', '# Api\n\n- api rule\n');
    await put('.github/AI_README.md', '# CI\n\n- every deploy workflow sets ADMIN_HOST\n');
    await put('.git/AI_README.md', '# not a real readme\n');
    await put('CLAUDE.md', 'Always update `./doc/implementation-steps.md`\n');
    await put('docs/implementation-steps.md', '# log\n');
  });

  after(async () => {
    await rm(ROOT, { recursive: true, force: true });
  });

  it('the scanner finds .github/AI_README.md but never .git', async () => {
    const index = await new AIReadmeScanner(ROOT).scan();
    const paths = index.readmes.map((r) => r.path);
    assert.ok(paths.includes('.github/AI_README.md'), paths.join(', '));
    assert.ok(!paths.some((p) => p.startsWith('.git/')));
  });

  it('get_context_for_file does not demand init when the project has READMEs elsewhere', async () => {
    const result = await getContextForFile({ projectRoot: ROOT, path: 'tools/x.ts', includeRoot: false });
    assert.doesNotMatch(result.formattedPrompt, /init_ai_readme\(/);
    assert.match(result.formattedPrompt, /No AI_README covers this path/);
  });

  it('collects each README once, root first, with the files it covers', async () => {
    const result = await collectDiffRules(
      ROOT,
      ['apps/web/src/app/x.ts', 'apps/web/src/y.ts', '.github/workflows/deploy.yml'],
      DEFAULT_EXCLUDE_PATTERNS
    );
    assert.deepStrictEqual(
      result.readmes.map((r) => r.path),
      ['AI_README.md', '.github/AI_README.md', 'apps/web/AI_README.md']
    );
    assert.deepStrictEqual(result.readmes[0]!.appliesTo, ['*']);
    assert.deepStrictEqual(result.readmes[2]!.appliesTo, ['apps/web/src/app/x.ts', 'apps/web/src/y.ts']);
    assert.ok(!result.readmes.some((r) => r.path === 'apps/api/AI_README.md'));
    assert.deepStrictEqual(result.instructionFiles, ['CLAUDE.md']);
  });

  it('reports stale references, resolving by subtree suffix first', async () => {
    const result = await collectDiffRules(ROOT, ['apps/web/a.ts'], DEFAULT_EXCLUDE_PATTERNS);
    const stale = result.staleReferences.map((s) => `${s.file}:${s.reference}`);
    // shared/page-range.ts resolves to apps/web/src/app/shared/page-range.ts.
    assert.deepStrictEqual(stale.sort(), ['CLAUDE.md:doc/implementation-steps.md', 'apps/web/AI_README.md:docs/missing.md']);
  });

  it('resolves paths written relative to a directory above the README', async () => {
    const paths = await listProjectPaths(ROOT, DEFAULT_EXCLUDE_PATTERNS);
    const content = 'See `docs/implementation-steps.md`, `app/shared/page-range.ts` and `apps/web/`';
    assert.deepStrictEqual(findStaleReferences('apps/api/AI_README.md', content, paths), []);
  });

  it('a file reference never resolves to a directory of the same name, or the reverse', async () => {
    const paths = await listProjectPaths(ROOT, DEFAULT_EXCLUDE_PATTERNS);
    const stale = findStaleReferences('AI_README.md', '`docs/implementation-steps.md/` `apps/web.ts`', paths);
    assert.deepStrictEqual(stale.map((s) => s.reference), ['docs/implementation-steps.md/', 'apps/web.ts']);
  });

  it('excluded files are reported, not routed', async () => {
    const result = await collectDiffRules(ROOT, ['dist/bundle.js', 'apps/api/a.ts'], DEFAULT_EXCLUDE_PATTERNS);
    assert.deepStrictEqual(result.excludedFiles, ['dist/bundle.js']);
    assert.deepStrictEqual(result.changedFiles, ['apps/api/a.ts']);
  });

  it('formats rules with citable line numbers', async () => {
    const result = await collectDiffRules(ROOT, ['apps/web/a.ts'], DEFAULT_EXCLUDE_PATTERNS);
    const text = formatDiffRules(result);
    assert.match(text, /### apps\/web\/AI_README\.md \(applies to: `apps\/web\/a\.ts`\)/);
    assert.match(text, /#### Imports\n\[L4\] - use `@app\/\*`/);
    assert.match(text, /- CLAUDE\.md:1 `doc\/implementation-steps\.md`/);
  });
});
