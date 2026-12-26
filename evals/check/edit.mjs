/**
 * node evals/check/edit.mjs <case>         puts the branch in a folder to edit; a new name starts empty
 * node evals/check/edit.mjs <case> save    writes what changed there to <case>.patch
 *
 * A patch is never edited by hand: its line counts would no longer fit.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cache } from '../harness.mjs';
import { buildProject, here } from './project.mjs';

const [name = '', save] = process.argv.slice(2);
if (!/^[a-z][a-z-]*$/.test(name)) throw new Error('Give the name of a case, such as group-rates');
const file = join(here, `${name}.patch`);
const saved = existsSync(file) ? readFileSync(file, 'utf-8').replace(/\r\n/g, '\n') : '';
const dir = join(cache, 'check', 'edit', name);
const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' });

function edited() {
  git('add', '-A');
  return git('diff', '--cached', '--no-ext-diff', '--no-color', 'origin/main');
}

if (save === 'save') {
  writeFileSync(file, edited());
  console.log(`Written: ${file}`);
} else {
  if (existsSync(dir) && edited() !== saved) throw new Error(`Not saved yet: ${dir}\nSave it, or delete that folder.`);
  rmSync(dir, { recursive: true, force: true });
  cpSync(buildProject(name, saved), dir, { recursive: true });
  git('reset', '-q', '--soft', 'origin/main');
  console.log(`Edit the files in ${dir}\nthen run the same command with "save" behind it.`);
}
