/**
 * Rules that directory inheritance does not deliver (or delivers too widely),
 * in the core functions and through the tools that use them.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { dirname, join, sep } from 'path';
import {
  fieldsSetIn,
  findCrossReferences,
  findMisplacedSections,
  measureContexts,
  renderCrossReferences,
} from '../../src/core/placement.js';
import { collectDiffRules, formatDiffRules } from '../../src/core/diffRules.js';
import { findDuplicateRules } from '../../src/core/overlap.js';
import { DEFAULT_EXCLUDE_PATTERNS } from '../../src/core/scanner.js';
import { getContextForFile } from '../../src/tools/getContext.js';
import { updateAIReadme } from '../../src/tools/update.js';
import { validateAIReadmes } from '../../src/tools/validate.js';

const ROOT = join(process.cwd(), 'tests', 'temp-placement');

const FILES: Record<string, string> = {
  'AI_README.md': '# Root\n\n## Rules\n- Comments in English',
  'api/AI_README.md': [
    '# api',
    '',
    '## Money',
    '- `ZERO_DECIMALS` is copied in packages/types/src/money.ts — keep in sync BY HAND',
    '- Clients live in `packages/types` and pages/form',
    '- Config is read once, see src/config.ts',
    '```',
    'cat packages/types/src/example.ts',
    '```',
  ].join('\n'),
  'web/AI_README.md': '# web\n\n## Shared\n- `shared/dates.ts` is duplicated in admin — keep in sync BY HAND\n- Probe: see .github/scripts/smoke.sh',
  'web/pages/stock/AI_README.md': '# stock\n\n## Lots\n- Lots sort by date\n\n## Form rows (pages/form)\n- `addRow()` seeds the currency from `listCurrency()`\n- Rows keep a stable key\n\n## Excel\nSee app/shared/excel.ts.\n- Exported file NEVER contains internal notes',
  'web/pages/form/AI_README.md': '# form\n\n## Fields\n- Save stays disabled while uploading',
  'api/src/config.ts': '',
  'web/src/config.ts': '',
  'web/app/shared/dates.ts': '',
  'web/app/shared/excel.ts': '',
  'admin/app/shared/dates.ts': '',
  'packages/types/src/money.ts': '',
  'web/pages/form/form.ts': '',
  '.github/scripts/smoke.sh': '',
  'libs/kit/.git/HEAD': '',
};

const readmes = Object.entries(FILES)
  .filter(([path]) => path.endsWith('AI_README.md'))
  .map(([path, content]) => ({ path, content }));
const cited = (target: string) => findCrossReferences([target], readmes, ROOT).map((r) => `${r.path}:${r.line}`);

before(async () => {
  await rm(ROOT, { recursive: true, force: true });
  for (const [path, content] of Object.entries(FILES)) {
    await mkdir(dirname(join(ROOT, path)), { recursive: true });
    await writeFile(join(ROOT, path), content);
  }
});
after(() => rm(ROOT, { recursive: true, force: true }));

describe('findCrossReferences', () => {
  it('brings a rule to the file it names in another directory', () => {
    assert.deepStrictEqual(cited('packages/types/src/money.ts'), ['api/AI_README.md:4']);
    assert.deepStrictEqual(cited('.github/scripts/smoke.sh'), ['web/AI_README.md:5']);
  });

  it('a shortened path means every file ending that way, except where the README already loads', () => {
    assert.deepStrictEqual(cited('admin/app/shared/dates.ts'), ['web/AI_README.md:4']);
    assert.deepStrictEqual(cited('web/app/shared/dates.ts'), []);
  });

  it('a path that exists next to the README means that file only', () => {
    assert.deepStrictEqual(cited('web/src/config.ts'), []);
  });

  it('a directory in a heading brings the section; inside a rule it brings nothing', () => {
    assert.deepStrictEqual(cited('web/pages/form/form.ts'), ['web/pages/stock/AI_README.md:7', 'web/pages/stock/AI_README.md:8']);
    assert.deepStrictEqual(cited('packages/types/src/other.ts'), []);
  });

  it('a line that is only a pointer brings the rules of its section, not itself', () => {
    assert.deepStrictEqual(cited('web/app/shared/excel.ts'), ['web/pages/stock/AI_README.md:12']);
    // No section: nothing says which rules the pointer is about.
    const flat = { path: 'api/AI_README.md', content: '# api\n\n- one rule\n- another\n- See app/shared/excel.ts.' };
    assert.deepStrictEqual(findCrossReferences(['web/app/shared/excel.ts'], [flat], ROOT), []);
  });

  it('a submodule or vendored package only speaks for its own files', () => {
    for (const kit of ['libs/kit', 'vendor/kit', 'third_party/kit']) {
      const guide = { path: `${kit}/docs/AI_README.md`, content: '# kit\n\n## Rules\n- Defaults live in src/config.ts' };
      assert.deepStrictEqual(findCrossReferences(['web/src/config.ts'], [guide], ROOT), [], kit);
      assert.strictEqual(findCrossReferences([`${kit}/src/config.ts`], [guide], ROOT).length, 1, kit);
    }
  });

  it('ignores paths in code blocks', () => {
    assert.deepStrictEqual(cited('packages/types/src/example.ts'), []);
  });

  describe('with the fields a file sets', () => {
    const RULE = '- `Order.total` never changes after payment; corrections go to `Order.adjustments[]`';
    const about = (source: string, rule = RULE, path = 'api/models/AI_README.md', file = 'web/pay.ts') =>
      findCrossReferences([file], [{ path, content: `# m\n\n## Rules\n${rule}` }], ROOT, new Map([[file, fieldsSetIn(source)]]));

    it('brings a rule about a field to the file that sets it', () => {
      const [found, ...rest] = about('order.total = sum(order);\norder.status = "paid";');
      assert.deepStrictEqual(rest, []);
      assert.deepStrictEqual([found?.line, found?.names, found?.fields], [4, ['web/pay.ts'], ['Order.total']]);
      assert.match(
        renderCrossReferences([found!], { names: true }),
        /#### api\/models\/AI_README\.md › Rules \(names `Order\.total`, set in `web\/pay\.ts`\)\n\[L4\] - `Order\.total` never/
      );
    });

    it('whatever the object is called, as long as its name ends in the type', () => {
      for (const line of ['newOrder.total += 5', 'self.old_order.total = x', 'order!.total ??= 0', '$order->total = 1;', 'Order.total\n  = 1'])
        assert.strictEqual(about(line).length, 1, line);
      for (const line of ['reorder.total = 1', 'invoice.total = 1', 'order.totals = 1', 'order.items.total = 1'])
        assert.deepStrictEqual(about(line), [], line);
    });

    it('not when the file only reads the field', () => {
      for (const line of ['if (order.total === 0)', 'order.total == 0', 'order.total >= 1', 'x = order.total', '(order.total => 1)', 'order.total != 1'])
        assert.deepStrictEqual(about(line), [], line);
    });

    it('not for a method, a code block or plain text', () => {
      for (const rule of ['- `Order.total()` is slow', '- Example:\n  ```\n  `Order.total`\n  ```', '- Order.total is a number'])
        assert.deepStrictEqual(about('order.total = 1', rule), [], rule);
    });

    it('not from a vendored package, and not where the README loads anyway', () => {
      assert.deepStrictEqual(about('order.total = 1', RULE, 'vendor/kit/AI_README.md'), []);
      assert.deepStrictEqual(about('order.total = 1', RULE, 'web/AI_README.md'), []);
    });

    it('a rule that names the file too is listed once, for the file', () => {
      const [found, ...rest] = about('order.total = 1', '- `Order.total` is set in `web/pay.ts` only');
      assert.deepStrictEqual([rest, found?.names, found?.fields], [[], ['web/pay.ts'], undefined]);
    });
  });
});

describe('findMisplacedSections', () => {
  it('reports a section about a directory that has its own README', () => {
    assert.deepStrictEqual(findMisplacedSections(readmes, ROOT), [
      { path: 'web/pages/stock/AI_README.md', line: 6, heading: '## Form rows (pages/form)', home: 'web/pages/form/AI_README.md' },
    ]);
  });

  it('not a heading that ties two places, names a parent or child, or a directory without a README', () => {
    const headings = ['## Kept in sync with pages/form', '## Overrides (web/pages)', '## Rows (pages/stock/rows)', '## Upload (services/media)'];
    const content = `# stock\n\n${headings.join('\n- rule\n\n')}\n- rule`;
    const all = [...readmes.filter((r) => !r.path.includes('stock')), { path: 'web/pages/stock/AI_README.md', content }];
    assert.deepStrictEqual(findMisplacedSections([...all, { path: 'web/pages/AI_README.md', content: '' }, { path: 'web/pages/stock/rows/AI_README.md', content: '' }], ROOT), []);
  });

  it('never points at a directory of the same name in another app', () => {
    const admin = { path: 'admin/pages/form/AI_README.md', content: '' };
    // web/pages/form exists, so the heading means it, and it has no README here.
    const without = readmes.filter((r) => r.path !== 'web/pages/form/AI_README.md');
    assert.deepStrictEqual(findMisplacedSections([...without, admin], ROOT), []);
    // From elsewhere the name fits both apps.
    const guide = { path: 'api/AI_README.md', content: '# api\n\n## Form fields (pages/form)\n- rule' };
    const both = [guide, admin, { path: 'web/pages/form/AI_README.md', content: '' }];
    assert.deepStrictEqual(findMisplacedSections(both, ROOT), []);
    assert.strictEqual(findMisplacedSections(both.slice(0, 2), ROOT)[0]?.home, admin.path);
  });
});

it('measureContexts adds up the whole chain, heaviest first', () => {
  const contexts = measureContexts([
    { path: 'a/b/AI_README.md', tokens: 5 },
    { path: 'AI_README.md', tokens: 100 },
    { path: 'a/AI_README.md', tokens: 20 },
    { path: 'ab/AI_README.md', tokens: 1 },
  ]);
  assert.deepStrictEqual(contexts.map((c) => [c.dir, c.tokens]), [['a/b', 125], ['a', 120], ['ab', 101], ['.', 100]]);
  assert.deepStrictEqual(contexts[0]!.readmes.map((r) => r.path), ['AI_README.md', 'a/AI_README.md', 'a/b/AI_README.md']);
});

describe('a README written to hang the checks', () => {
  it('a very long line takes linear time', () => {
    const size = 60_000;
    const lines = [
      `- ${'a'.repeat(size)}`,
      `- ${'a/'.repeat(size / 2)}a`,
      `- \`${'/'.repeat(size)}`,
      `- a/${'.'.repeat(size)}x`,
      `- x\n  \`\`\`\n${'\n'.repeat(size)}x\n  \`\`\``,
      `## ${'a'.repeat(size)}\n- rule`,
    ];
    const start = Date.now();
    for (const line of lines) {
      const all = [{ path: 'AI_README.md', content: '# T\n\n## R\n- rule' }, { path: 'sub/AI_README.md', content: `# S\n\n## R\n${line}` }];
      findDuplicateRules(all);
      findCrossReferences(['web/src/config.ts'], all, ROOT, new Map([['web/src/config.ts', new Set(['a.b'])]]));
      findMisplacedSections(all, ROOT);
    }
    for (const source of ['a'.repeat(size), 'a.'.repeat(size / 2), `a.${'b'.repeat(size)}`, `a.b${' '.repeat(size)}`, 'a.b '.repeat(size / 4)]) {
      assert.strictEqual(fieldsSetIn(source).size, 0);
    }
    // Milliseconds when linear, 20 seconds and more when not.
    assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
  });

  it('a path that never reaches the root ends the walk', () => {
    const odd = { path: '/odd/AI_README.md', content: '# odd\n\n## Rows (pages/form)\n- See src/config.ts' };
    assert.ok(findCrossReferences(['web/src/config.ts'], [odd], ROOT));
    assert.ok(findMisplacedSections([odd], ROOT));
  });

  it('a backslash in a directory name is not a separator outside Windows', { skip: sep === '\\' }, async () => {
    const dir = join(ROOT, '\\odd');
    await mkdir(dir);
    await writeFile(join(dir, 'AI_README.md'), '# odd\n\n## Rows (pages/form)\n- See src/config.ts');
    try {
      const result = await validateAIReadmes({ projectRoot: ROOT });
      assert.ok('results' in result && result.results);
      assert.ok(result.results.some((r) => r.filePath === '\\odd/AI_README.md'), result.results.map((r) => r.filePath).join(' '));
      await getContextForFile({ projectRoot: ROOT, path: 'web/src/config.ts', includeRoot: true });
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});

describe('through the tools', () => {
  it('get_context_for_file shows the rule, for either path separator', async () => {
    for (const path of ['packages/types/src/money.ts', 'packages\\types\\src\\money.ts']) {
      const result = await getContextForFile({ projectRoot: ROOT, path, includeRoot: true });
      assert.match(result.formattedPrompt, /Rules elsewhere that name this path[\s\S]*#### api\/AI_README\.md › Money\n\[L4\] - `ZERO_DECIMALS`/);
    }
  });

  it('names the README and section once for several rules', async () => {
    const { formattedPrompt } = await getContextForFile({ projectRoot: ROOT, path: 'web/pages/form/form.ts', includeRoot: true });
    assert.match(formattedPrompt, /If one contradicts a rule above, follow the rule above/);
    assert.match(formattedPrompt, /› Form rows \(pages\/form\)\n\[L7\] - `addRow\(\)`[^\n]*\n\[L8\] - Rows keep a stable key\n/);
  });

  it('get_context_for_file adds nothing when no rule names the path', async () => {
    const result = await getContextForFile({ projectRoot: ROOT, path: 'web/src/config.ts', includeRoot: true });
    assert.doesNotMatch(result.formattedPrompt, /Rules elsewhere/);
  });

  it('get_rules_for_diff lists it once, and not when its README is already listed', async () => {
    const alone = await collectDiffRules(ROOT, ['packages/types/src/money.ts'], DEFAULT_EXCLUDE_PATTERNS);
    assert.deepStrictEqual(alone.crossReferences.map((r) => [r.path, r.line, r.names]), [['api/AI_README.md', 4, ['packages/types/src/money.ts']]]);
    assert.match(formatDiffRules(alone), /#### api\/AI_README\.md › Money \(names `packages\/types\/src\/money\.ts`\)\n\[L4\] - `ZERO_DECIMALS`/);

    const both = await collectDiffRules(ROOT, ['packages/types/src/money.ts', 'api/src/config.ts'], DEFAULT_EXCLUDE_PATTERNS);
    assert.deepStrictEqual(both.crossReferences, []);
  });

  it('validate reports the misplaced section, a repeated rule and the heaviest context', async () => {
    const rule = '- `httpErrors` toasts EVERY failure BEFORE the caller catches it';
    await writeFile(join(ROOT, 'admin', 'AI_README.md'), `# admin\n\n## Http\n${rule}`);
    await writeFile(join(ROOT, 'admin', 'app', 'AI_README.md'), `# app\n\n## Http\n${rule}`);
    try {
      const result = await validateAIReadmes({ projectRoot: ROOT, config: { tokenBudget: 5 } });
      assert.ok('results' in result && result.results);
      const issues = result.results.flatMap((r) => r.issues.map((i) => ({ file: r.filePath, ...i })));
      const at = (name: string) => issues.filter((i) => i.rule === name).map((i) => `${i.file}:${i.line}`);
      assert.deepStrictEqual(at('duplicate-rule'), ['admin/app/AI_README.md:4']);
      assert.deepStrictEqual(at('misplaced-section'), ['web/pages/stock/AI_README.md:6']);
      assert.match(result.summary!.heaviestContext!, /an edit in web\/pages\/stock loads \d+ tokens of rules \(target 20\)/);
      const roomy = await validateAIReadmes({ projectRoot: ROOT, config: { tokenBudget: 4000 } });
      assert.ok('summary' in roomy && roomy.summary && !('heaviestContext' in roomy.summary));
    } finally {
      await rm(join(ROOT, 'admin', 'AI_README.md'));
      await rm(join(ROOT, 'admin', 'app', 'AI_README.md'));
    }
  });

  it('update_ai_readme names the rule a new one may contradict, and stays quiet otherwise', async () => {
    const readmePath = 'web/pages/form/AI_README.md';
    const original = await readFile(join(ROOT, readmePath), 'utf-8');
    const add = (content: string) => updateAIReadme({ projectRoot: ROOT, readmePath, operations: [{ type: 'append', content }] });
    try {
      const quiet = await add('- Drafts autosave every minute');
      assert.doesNotMatch(quiet.summary, /recorded elsewhere/);
      const noted = await add('- `addRow()` seeds the currency from the store default, not `listCurrency()`');
      assert.strictEqual(noted.success, true);
      assert.match(noted.summary, /web\/pages\/stock\/AI_README\.md:7/);
    } finally {
      await writeFile(join(ROOT, readmePath), original);
    }
  });
});
