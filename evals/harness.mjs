/** Shared by the eval configs: what to test comes from a git ref, projects are written to disk. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
// Ignored by git, and inside the repo so a built server finds its packages.
export const cache = join(repo, 'node_modules', '.cache', 'prompt-evals');
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();

/** EVAL_REFS="main,my-branch" as [{ ref, sha }]. */
export const refs = () =>
  (process.env.EVAL_REFS ?? 'main,HEAD')
    .split(',')
    .map((ref) => ({ ref, sha: git('rev-parse', '--short=10', `${ref}^{commit}`) }));

export function writeTree(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function exportRef(sha, dir, ...paths) {
  const files = git('ls-tree', '-r', '--name-only', sha, ...paths).split('\n');
  writeTree(dir, Object.fromEntries(files.map((p) => [p, execFileSync('git', ['show', `${sha}:${p}`], { cwd: repo })])));
}

export function buildServer(sha) {
  const dir = join(cache, 'servers', sha);
  const entry = join(dir, 'dist', 'index.js');
  if (existsSync(entry)) return entry;
  exportRef(sha, dir, 'src', 'package.json', 'tsconfig.json', 'tsup.config.ts');
  execFileSync(process.execPath, [join(repo, 'node_modules', 'tsup', 'dist', 'cli-default.js')], { cwd: dir, stdio: 'pipe' });
  return entry;
}

/** The Claude Code plugin of a ref: its skills and hooks. */
export function exportPlugin(sha) {
  const dir = join(cache, 'plugins', sha);
  if (!existsSync(dir)) exportRef(sha, dir, 'claude-plugin');
  return join(dir, 'claude-plugin');
}
