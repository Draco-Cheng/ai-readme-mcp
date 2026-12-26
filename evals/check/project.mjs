/** Turns project.txt and a case's patch into a git repository with one branch to check. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cache, writeTree } from '../harness.mjs';

export const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf-8').replace(/\r\n/g, '\n');

const [, ...parts] = read('project.txt').split(/^-- (.+) --\n/m);
const files = {};
for (let i = 0; i < parts.length; i += 2) files[parts[i]] = parts[i + 1];

/** @returns {string} a repository on branch `name`, with origin/main where the branch started */
export function buildProject(name, patch = read(`${name}.patch`)) {
  // Named by content: an edited case never reuses files of its older version.
  const hash = createHash('sha256').update(JSON.stringify([files, patch])).digest('hex').slice(0, 10);
  const root = join(cache, 'check', `${name}-${hash}`);
  const dir = join(root, 'skerry');
  const done = join(root, 'done');
  if (existsSync(done)) return dir;

  rmSync(root, { recursive: true, force: true }); // Left by a run that was stopped halfway.
  writeTree(dir, files);
  const git = (args, input) =>
    execFileSync('git', args, {
      cwd: dir,
      input,
      stdio: ['pipe', 'pipe', 'inherit'],
      env: {
        ...process.env,
        // Your own git settings (hooks, signing, line endings) stay out of it.
        GIT_CONFIG_GLOBAL: join(root, 'none'),
        GIT_CONFIG_NOSYSTEM: '1',
        ...Object.fromEntries(
          ['AUTHOR', 'COMMITTER'].flatMap((who) => [
            [`GIT_${who}_NAME`, 'Eval'],
            [`GIT_${who}_EMAIL`, 'eval@example.org'],
            [`GIT_${who}_DATE`, '2026-12-01T09:00:00Z'],
          ])
        ),
      },
    });
  git(['init', '-q', '-b', 'main']);
  // For edit.mjs, where you do use your own git settings; the repository's own win.
  git(['config', 'core.autocrlf', 'false']);
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'Ferry bookings']);
  git(['clone', '-q', '--bare', '.', join(root, 'origin.git')]);
  git(['remote', 'add', 'origin', join(root, 'origin.git')]);
  git(['update-ref', 'refs/remotes/origin/main', 'main']);
  git(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main']);
  git(['switch', '-q', '-c', name]);
  if (patch) {
    git(['apply', '--index', '-'], patch);
    git(['commit', '-q', '-m', name.replaceAll('-', ' ')]);
  }
  writeFileSync(done, '');
  return dir;
}
