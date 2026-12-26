/**
 * get_rules_for_diff edge cases: git paths from a subdirectory projectRoot,
 * option-shaped base refs, and dot-directories the scanner must skip.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { simpleGit } from 'simple-git';
import { changedFilesFromGit, collectDiffRules, formatDiffRules } from '../../src/core/diffRules.js';
import { AIReadmeScanner, DEFAULT_EXCLUDE_PATTERNS } from '../../src/core/scanner.js';
import { rulesForDiffSchema } from '../../src/tools/rulesForDiff.js';

const ROOT = join(process.cwd(), 'tests', 'temp-diff-rules-git');

async function put(rel: string, content: string) {
  const full = join(ROOT, rel);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, content);
}

describe('changedFilesFromGit from a subdirectory projectRoot', () => {
  before(async () => {
    await rm(ROOT, { recursive: true, force: true });
    await put('pkg/src/tracked.ts', 'export const a = 1;\n');
    await put('other/outside.ts', 'export const b = 1;\n');
    const git = simpleGit(ROOT);
    await git.init();
    await git.addConfig('user.name', 'test');
    await git.addConfig('user.email', 'test@example.com');
    await git.addConfig('commit.gpgsign', 'false');
    await git.add('.');
    await git.commit('init');
    await put('pkg/src/tracked.ts', 'export const a = 2;\n');
    await put('pkg/src/untracked.ts', 'export const c = 1;\n');
    await put('other/outside.ts', 'export const b = 2;\n');
  });

  after(async () => {
    await rm(ROOT, { recursive: true, force: true });
  });

  it('returns modified and untracked files relative to projectRoot, and nothing outside it', async () => {
    const { files, untracked } = await changedFilesFromGit(join(ROOT, 'pkg'));
    assert.deepEqual(files, ['src/tracked.ts', 'src/untracked.ts']);
    assert.deepEqual(untracked, ['src/untracked.ts']);
  });
});

describe('a branch that moves a file and sets a field of another directory', () => {
  const DIR = join(process.cwd(), 'tests', 'temp-diff-rules-move');
  const write = async (rel: string, content: string) => {
    await mkdir(dirname(join(DIR, rel)), { recursive: true });
    await writeFile(join(DIR, rel), content);
  };
  let result: Awaited<ReturnType<typeof collectDiffRules>>;

  before(async () => {
    await rm(DIR, { recursive: true, force: true });
    await write('mail/AI_README.md', '# mail\n\n- Nothing goes out at night. See `mail/quiet-hours.ts`\n');
    await write('mail/quiet-hours.ts', 'export const isQuiet = (hour: number) => hour < 7 || hour > 21;\n'.repeat(5));
    await write('models/AI_README.md', '# models\n\n- `Order.total` never changes after payment\n- `Order.code` is unique\n');
    await write('jobs/說明.ts', 'export const a = 1;\n');
    const git = simpleGit(DIR);
    await git.init(['-b', 'main']);
    await git.addConfig('user.name', 'test');
    await git.addConfig('user.email', 'test@example.com');
    await git.addConfig('commit.gpgsign', 'false');
    await git.add('.');
    await git.commit('one');
    await git.checkoutLocalBranch('work');
    await git.mv('mail/quiet-hours.ts', 'jobs/quiet-hours.ts');
    await write('jobs/說明.ts', 'export const a = 2;\n');
    await write('jobs/pay.ts', 'order.total = 5;\n');
    await write('jobs/dump.sql', `order.code = 1;${' '.repeat(1_000_000)}`);
    await git.add('.');
    await git.commit('two');
    const { files } = await changedFilesFromGit(DIR, 'main');
    result = await collectDiffRules(DIR, files, DEFAULT_EXCLUDE_PATTERNS);
  });

  after(async () => {
    await rm(DIR, { recursive: true, force: true });
  });

  it('counts the moved file at both paths, and reads names git would quote', () => {
    assert.deepEqual(result.changedFiles, ['jobs/dump.sql', 'jobs/pay.ts', 'jobs/quiet-hours.ts', 'jobs/說明.ts', 'mail/quiet-hours.ts']);
  });

  it('lists the rules of the directory the file left, with the path that is gone', () => {
    assert.deepEqual(result.readmes.map((r) => [r.path, r.appliesTo]), [['mail/AI_README.md', ['mail/quiet-hours.ts']]]);
    assert.deepEqual(result.staleReferences.map((s) => `${s.file}:${s.line} ${s.reference}`), ['mail/AI_README.md:3 mail/quiet-hours.ts']);
  });

  it('lists a rule elsewhere about a field the branch sets, but does not read a huge file for it', () => {
    assert.deepEqual(result.crossReferences.map((r) => [r.path, r.line, r.fields]), [['models/AI_README.md', 3, ['Order.total']]]);
    assert.match(formatDiffRules(result), /name a changed file or a field it sets[\s\S]*\(names `Order\.total`, set in `jobs\/pay\.ts`\)/);
  });
});

describe('rulesForDiffSchema base', () => {
  it('accepts a ref', () => {
    assert.strictEqual(rulesForDiffSchema.parse({ projectRoot: '.', base: 'origin/main' }).base, 'origin/main');
  });

  it('rejects an option-shaped base', () => {
    assert.throws(() => rulesForDiffSchema.parse({ projectRoot: '.', base: '--output=x' }));
  });
});

describe('scanner skips worktrees, build caches and virtualenvs', () => {
  const DIR = join(process.cwd(), 'tests', 'temp-diff-rules-dot');

  before(async () => {
    await rm(DIR, { recursive: true, force: true });
    for (const rel of [
      'AI_README.md',
      '.github/AI_README.md',
      '.claude/worktrees/feat-x/AI_README.md',
      '.nx/cache/123/apps/web/AI_README.md',
      '.turbo/cache/AI_README.md',
      '.venv/lib/pkg/AI_README.md',
    ]) {
      await mkdir(dirname(join(DIR, rel)), { recursive: true });
      await writeFile(join(DIR, rel), '# AI_README\n\n- rule\n');
    }
  });

  after(async () => {
    await rm(DIR, { recursive: true, force: true });
  });

  it('finds .github but not .claude/worktrees, .nx, .turbo or .venv', async () => {
    const index = await new AIReadmeScanner(DIR, { excludePatterns: DEFAULT_EXCLUDE_PATTERNS }).scan();
    assert.deepEqual(index.readmes.map((r) => r.path).sort(), ['.github/AI_README.md', 'AI_README.md']);
  });
});

describe('collectDiffRules noise reduction', () => {
  const DIR = join(process.cwd(), 'tests', 'temp-diff-rules-noise');

  before(async () => {
    await rm(DIR, { recursive: true, force: true });
    const files: Record<string, string | Buffer> = {
      'AI_README.md': '# Root\n\n- root rule\n',
      'apps/web/AI_README.md': '# Web\n\n- web rule\n- See `apps/web/gone.ts`\n',
      'apps/web/src/a.ts': 'export const a = 1;\n',
      'ERROR/crash.dmp': Buffer.from([0x4d, 0x44, 0x00, 0x01, 0x02]),
      'notes/Untitled': 'scratch\n',
    };
    for (const [rel, content] of Object.entries(files)) {
      await mkdir(dirname(join(DIR, rel)), { recursive: true });
      await writeFile(join(DIR, rel), content);
    }
  });

  after(async () => {
    await rm(DIR, { recursive: true, force: true });
  });

  it('skips binary files instead of routing them', async () => {
    const result = await collectDiffRules(DIR, ['ERROR/crash.dmp', 'apps/web/src/a.ts'], DEFAULT_EXCLUDE_PATTERNS);
    assert.deepEqual(result.binaryFiles, ['ERROR/crash.dmp']);
    assert.deepEqual(result.readmes.find((r) => r.path === 'AI_README.md')?.appliesTo, ['apps/web/src/a.ts']);
    assert.match(formatDiffRules(result), /Binary, skipped: `ERROR\/crash\.dmp`/);
  });

  it('a README-only change pulls in no parent rules, but its stale paths are still reported', async () => {
    const result = await collectDiffRules(DIR, ['apps/web/AI_README.md'], DEFAULT_EXCLUDE_PATTERNS);
    assert.deepEqual(result.changedReadmes, ['apps/web/AI_README.md']);
    assert.deepEqual(result.readmes, []);
    assert.deepEqual(result.staleReferences.map((s) => s.reference), ['apps/web/gone.ts']);
    assert.match(formatDiffRules(result), /check them with validate_ai_readmes/);
  });

  it('marks untracked files in the output', async () => {
    const result = await collectDiffRules(
      DIR,
      ['apps/web/src/a.ts', 'notes/Untitled'],
      DEFAULT_EXCLUDE_PATTERNS,
      ['notes/Untitled']
    );
    assert.deepEqual(result.untrackedFiles, ['notes/Untitled']);
    const text = formatDiffRules(result);
    assert.match(text, /`notes\/Untitled` \(untracked\)/);
    assert.doesNotMatch(text, /`apps\/web\/src\/a\.ts` \(untracked\)/);
  });
});
