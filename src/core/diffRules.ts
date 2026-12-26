/**
 * Collect the rules a set of changed files must follow.
 *
 * Built for reviewing a diff against AI_README conventions. Doing that with
 * get_context_for_file means one call per directory, and every call repeats
 * the whole parent chain (the root README comes back once per directory).
 * Here each README is returned ONCE, split into rules, with the changed files
 * it covers -- the reviewer decides which rules apply; this module never
 * judges, and never calls an LLM.
 */

import { existsSync } from 'fs';
import { open, readFile, stat } from 'fs/promises';
import { basename, join } from 'path';
import { minimatch } from 'minimatch';
import { simpleGit } from 'simple-git';
import { AIReadmeScanner, DEFAULT_EXCLUDE_PATTERNS } from './scanner.js';
import { ContextRouter } from './router.js';
import { parseRules } from './rules.js';
import { findStaleReferences, listProjectPaths } from './references.js';
import { fieldsSetIn, findCrossReferences, renderCrossReferences } from './placement.js';
import type { DiffRules, StaleReference } from '../types/index.js';

/**
 * Root-level agent instruction files. They hold project rules too (a
 * CLAUDE.md "always update the changelog"), but in no fixed format, so they
 * are listed for the reviewer to read rather than parsed into rules.
 */
export const INSTRUCTION_FILES = [
  'CLAUDE.md',
  'AGENTS.md',
  'GEMINI.md',
  '.github/copilot-instructions.md',
  '.cursorrules',
];

/** What git prints with `-z`. Without it, git quotes and escapes a name such as `說明.ts`. */
const paths = (out: string) => out.split('\0').filter(Boolean);

/**
 * Changed files from git, relative to projectRoot.
 *
 * With `base`: everything the branch changed since it left `base`
 * (`base...HEAD`), plus uncommitted and untracked work when
 * `includeUncommitted`. Without `base`: uncommitted and untracked work only.
 * A moved file is there with both paths: rules where it was may still name it.
 */
export async function changedFilesFromGit(
  projectRoot: string,
  base?: string,
  includeUncommitted = true
): Promise<{ files: string[]; untracked: string[] }> {
  const git = simpleGit(projectRoot);
  const files = new Set<string>();
  const untracked = new Set<string>();
  // `--relative`: git diff prints paths from the repo root, while ls-files prints
  // them from the cwd. When projectRoot is a subdirectory (a monorepo package),
  // mixing the two left repo-root paths that match no README, so their rules
  // were silently dropped. --relative also drops files outside projectRoot.
  const changed = async (range: string) =>
    paths(await git.diff(['--name-only', '-z', '--no-renames', '--relative', range]));
  if (base) {
    for (const f of await changed(`${base}...HEAD`)) files.add(f);
  }
  if (!base || includeUncommitted) {
    for (const f of await changed('HEAD')) files.add(f);
    for (const f of paths(await git.raw(['ls-files', '-z', '--others', '--exclude-standard']))) {
      files.add(f);
      untracked.add(f);
    }
  }
  return { files: [...files].sort(), untracked: [...untracked].sort() };
}

/**
 * Same test git uses: a NUL byte in the first 8000 bytes means binary. Crash
 * dumps and images carry no text a rule could be about, and their paths pull
 * in READMEs for nothing. A deleted or unreadable file is not binary.
 */
async function isBinary(projectRoot: string, file: string): Promise<boolean> {
  let handle;
  try {
    handle = await open(join(projectRoot, file), 'r');
    const buf = Buffer.alloc(8000);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).includes(0);
  } catch {
    return false;
  } finally {
    await handle?.close();
  }
}

/** Above this size a file is data or generated: nobody sets a field in it by hand. */
const MAX_SOURCE_BYTES = 1_000_000;

/** Fields a changed file sets. The whole file, not only its changed lines: `files` comes without a diff. */
async function fieldsSetByFile(projectRoot: string, file: string): Promise<Set<string>> {
  const path = join(projectRoot, file);
  try {
    return fieldsSetIn((await stat(path)).size > MAX_SOURCE_BYTES ? '' : await readFile(path, 'utf-8'));
  } catch {
    return new Set(); // Deleted, or a submodule.
  }
}

const isReadme = (file: string) => basename(file).toLowerCase() === 'ai_readme.md';

export async function collectDiffRules(
  projectRoot: string,
  files: string[],
  excludePatterns: string[],
  untracked: string[] = []
): Promise<DiffRules> {
  const normalized = [...new Set(files.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '')))].sort();
  const excludedFiles = normalized.filter((f) =>
    excludePatterns.some((p) => minimatch(f, p, { dot: true }))
  );
  const changedFiles = normalized.filter((f) => !excludedFiles.includes(f));
  const untrackedSet = new Set(untracked.map((f) => f.replace(/\\/g, '/').replace(/^\.\//, '')));
  const untrackedFiles = changedFiles.filter((f) => untrackedSet.has(f));

  // An edited AI_README is checked by validate_ai_readmes (format, budget,
  // stale paths), and update_ai_readme already compared it with the other READMEs.
  // Routing it would pull in the whole parent chain -- code rules that do not
  // apply to editing a README (a two-README change once cost ~10k tokens).
  const changedReadmes = changedFiles.filter(isReadme);
  const binaryFiles: string[] = [];
  const routed: string[] = [];
  for (const f of changedFiles) {
    if (isReadme(f)) continue;
    if (await isBinary(projectRoot, f)) binaryFiles.push(f);
    else routed.push(f);
  }

  const scanner = new AIReadmeScanner(projectRoot, { excludePatterns, cacheContent: true });
  const index = await scanner.scan();
  const router = new ContextRouter(index);

  // README path -> changed files it covers, in first-seen order.
  const coverage = new Map<string, { content: string; files: string[]; level: number }>();
  for (const file of routed) {
    for (const ctx of await router.getContextForPath(file, true)) {
      const entry = coverage.get(ctx.path) ?? {
        content: ctx.content,
        files: [],
        level: ctx.path.split('/').length - 1,
      };
      entry.files.push(file);
      coverage.set(ctx.path, entry);
    }
  }

  // Root first, then deeper: a reviewer reads general rules before the
  // narrower ones that refine them.
  const ordered = [...coverage.entries()].sort(
    (a, b) => a[1].level - b[1].level || a[0].localeCompare(b[0])
  );

  const readmes = ordered.map(([path, { content, files: appliesTo }]) => ({
    path,
    // A README covering every changed file says so with one '*', not a list
    // that repeats the whole diff for the root README.
    appliesTo: appliesTo.length === routed.length && routed.length > 1 ? ['*'] : appliesTo,
    rules: parseRules(content),
  }));

  const fieldsSet = new Map<string, Set<string>>();
  for (const f of routed) fieldsSet.set(f, await fieldsSetByFile(projectRoot, f));
  // A README listed above already shows all its rules.
  const crossReferences = findCrossReferences(
    routed,
    index.readmes.filter((r) => !coverage.has(r.path)),
    projectRoot,
    fieldsSet
  );

  const instructionFiles = INSTRUCTION_FILES.filter((f) => existsSync(join(projectRoot, f)));

  const projectPaths = await listProjectPaths(projectRoot, DEFAULT_EXCLUDE_PATTERNS);
  const staleReferences: StaleReference[] = [];
  for (const [path, { content }] of ordered) {
    staleReferences.push(...findStaleReferences(path, content, projectPaths));
  }
  // An edited README is exactly where a newly broken path would be.
  for (const f of changedReadmes) {
    if (coverage.has(f)) continue;
    try {
      const content = await readFile(join(projectRoot, f), 'utf-8');
      staleReferences.push(...findStaleReferences(f, content, projectPaths));
    } catch {
      // Deleted in this diff: nothing to check.
    }
  }
  for (const f of instructionFiles) {
    const content = await readFile(join(projectRoot, f), 'utf-8');
    staleReferences.push(...findStaleReferences(f, content, projectPaths));
  }

  return {
    changedFiles,
    excludedFiles,
    untrackedFiles,
    binaryFiles,
    changedReadmes,
    readmes,
    crossReferences,
    instructionFiles,
    staleReferences,
  };
}

/** Compact markdown for the model: each README once, each rule with its line. */
export function formatDiffRules(result: DiffRules): string {
  const out: string[] = [];
  out.push(`## Rules for ${result.changedFiles.length} changed file(s)`);
  out.push('');
  if (result.changedFiles.length === 0) {
    out.push('_No changed files (after excludePatterns). Nothing to check._');
    return out.join('\n');
  }
  const untracked = new Set(result.untrackedFiles);
  const skipped = new Set([...result.binaryFiles, ...result.changedReadmes]);
  const code = (f: string) => `\`${f}\``;
  const routedList = result.changedFiles.filter((f) => !skipped.has(f));
  if (routedList.length) {
    out.push('Changed: ' + routedList.map((f) => code(f) + (untracked.has(f) ? ' (untracked)' : '')).join(', '));
  }
  if (result.excludedFiles.length) {
    out.push('Excluded by excludePatterns: ' + result.excludedFiles.map(code).join(', '));
  }
  if (result.binaryFiles.length) {
    out.push('Binary, skipped: ' + result.binaryFiles.map(code).join(', '));
  }
  if (result.changedReadmes.length) {
    out.push(
      'AI_README files changed: ' + result.changedReadmes.map(code).join(', ') +
        '. Not routed to parent rules; check them with validate_ai_readmes.'
    );
  }
  if (result.untrackedFiles.length) {
    out.push(
      '_(untracked) = never added to git. Often scratch output (logs, dumps); skip it unless it is real source._'
    );
  }
  out.push('');
  out.push(
    'Each rule below is a candidate, not a finding. Decide per rule whether the diff touches what it is about; ' +
      'most will not apply. Cite a rule as `<README path>:<line>`.'
  );

  for (const readme of result.readmes) {
    out.push('');
    const scope = readme.appliesTo[0] === '*' ? 'all changed files' : readme.appliesTo.map((f) => `\`${f}\``).join(', ');
    out.push(`### ${readme.path} (applies to: ${scope})`);
    let lastSection: string | null = null;
    for (const rule of readme.rules) {
      if (rule.section !== lastSection) {
        if (rule.section) out.push(`#### ${rule.section}`);
        lastSection = rule.section;
      }
      out.push(`[L${rule.line}] ${rule.text}`);
    }
  }

  if (result.crossReferences.length) {
    out.push('');
    out.push('### Rules elsewhere that name a changed file or a field it sets');
    out.push(renderCrossReferences(result.crossReferences, { names: true }));
  }

  if (result.instructionFiles.length) {
    out.push('');
    out.push('### Instruction files (not parsed; read them for project-wide rules)');
    for (const f of result.instructionFiles) out.push(`- \`${f}\``);
  }

  if (result.staleReferences.length) {
    out.push('');
    out.push('### Stale references (the rule names a path that does not exist)');
    for (const s of result.staleReferences) out.push(`- ${s.file}:${s.line} \`${s.reference}\``);
  }

  return out.join('\n');
}
