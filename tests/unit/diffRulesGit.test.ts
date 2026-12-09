/**
 * get_rules_for_diff edge cases: git paths from a subdirectory projectRoot,
 * option-shaped base refs, and dot-directories the scanner must skip.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join, dirname } from 'path';
import { simpleGit } from 'simple-git';
import { changedFilesFromGit } from '../../src/core/diffRules.js';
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
    const files = await changedFilesFromGit(join(ROOT, 'pkg'));
    assert.deepEqual(files, ['src/tracked.ts', 'src/untracked.ts']);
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

describe('scanner skips worktrees and virtualenvs', () => {
  const DIR = join(process.cwd(), 'tests', 'temp-diff-rules-dot');

  before(async () => {
    await rm(DIR, { recursive: true, force: true });
    for (const rel of [
      'AI_README.md',
      '.github/AI_README.md',
      '.claude/worktrees/feat-x/AI_README.md',
      '.venv/lib/pkg/AI_README.md',
    ]) {
      await mkdir(dirname(join(DIR, rel)), { recursive: true });
      await writeFile(join(DIR, rel), '# AI_README\n\n- rule\n');
    }
  });

  after(async () => {
    await rm(DIR, { recursive: true, force: true });
  });

  it('finds .github but not .claude/worktrees or .venv', async () => {
    const index = await new AIReadmeScanner(DIR, { excludePatterns: DEFAULT_EXCLUDE_PATTERNS }).scan();
    assert.deepEqual(index.readmes.map((r) => r.path).sort(), ['.github/AI_README.md', 'AI_README.md']);
  });
});
