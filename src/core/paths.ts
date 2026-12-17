import { existsSync, lstatSync, realpathSync, statSync } from 'fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path';

/**
 * Resolve a path a tool received against projectRoot.
 *
 * A relative path must mean "relative to projectRoot", never "relative to the
 * server's working directory". The two differ whenever the MCP client starts
 * the server somewhere other than the project (a monorepo package, another
 * folder), and then a relative readmePath read the wrong file.
 *
 * For reads only. Every write goes through resolveReadmeForWrite.
 */
export function resolveInProject(projectRoot: string, path: string): string {
  return isAbsolute(path) ? path : join(projectRoot, path);
}

export const README_FILENAME = 'AI_README.md';

/** True when `child` is `parent` or lies under it. Both must be resolved paths. */
function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Real path of `p`, following symlinks. For a path that does not exist yet,
 * resolves its nearest existing ancestor and re-appends the rest, so a
 * symlinked parent directory cannot smuggle a new file out of the project.
 */
function realPathOf(p: string): string {
  let existing = p;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return p;
    rest.unshift(basename(existing));
    existing = parent;
  }
  return join(realpathSync.native(existing), ...rest);
}

/**
 * Resolve a README path for a WRITE, or throw.
 *
 * The tools that write (update, compress) take caller-supplied paths, so they
 * must not be a general file-write primitive. The target must:
 * - be named AI_README.md (any case), and
 * - stay inside projectRoot, both as written and after following symlinks.
 * projectRoot itself must be an existing directory.
 */
export function resolveReadmeForWrite(projectRoot: string, path: string): string {
  if (!projectRoot || !existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) {
    throw new Error(`projectRoot is not an existing directory: ${projectRoot}`);
  }
  const root = resolve(projectRoot);
  const target = resolve(root, path);

  if (basename(target).toLowerCase() !== README_FILENAME.toLowerCase()) {
    throw new Error(`Refusing to write ${path}: only files named ${README_FILENAME} can be written.`);
  }
  if (!isInside(root, target)) {
    throw new Error(`Refusing to write ${path}: it is outside projectRoot (${projectRoot}).`);
  }

  // A dangling symlink reads as "missing", but writing to it creates its target.
  let link = false;
  try { link = lstatSync(target).isSymbolicLink(); } catch { /* does not exist */ }
  if (link && !existsSync(target)) {
    throw new Error(`Refusing to write ${path}: it is a symlink to a missing file.`);
  }

  const realRoot = realpathSync.native(root);
  const realTarget = realPathOf(target);
  if (!isInside(realRoot, realTarget) ||
      basename(realTarget).toLowerCase() !== README_FILENAME.toLowerCase()) {
    throw new Error(`Refusing to write ${path}: a symlink points it outside projectRoot or away from ${README_FILENAME}.`);
  }
  return target;
}
