/**
 * Find paths a convention file points at that no longer exist.
 *
 * A rule that names a moved or deleted file still reads as authoritative, and
 * an agent following it looks for the wrong file. Real case: a CLAUDE.md said
 * "always update `./doc/implementation-steps.md`" while the file had always
 * lived in `docs/` -- every agent read the rule, none could follow it to the
 * letter, and nothing flagged it.
 *
 * What counts as a path reference, deliberately narrow so the check stays
 * quiet on prose:
 *   - a backticked token containing `/` whose last segment has an extension
 *     (`shared/page-range.ts`) or that ends in `/` (`pages/checkout/`);
 *   - the target of a `See <path>` pointer, the writing guide's own form.
 * Skipped: globs and placeholders (`*`, `<`, `{`, `$`, `|`), URLs, routes
 * (leading `/`), import aliases (leading `@`), and slash tokens with no
 * extension (`text/html`, `apps/backend` -- too often not a path), one-segment
 * directories (`order/` is often a storage prefix), and every reference on a
 * line that records a rename (it names the old path on purpose).
 *
 * Resolution is generous, because READMEs write paths relative to whatever
 * reads naturally: the README's own directory, any directory above it (a
 * README in apps/backend/services/x/ says `routers/ops/backup.py`, meaning
 * apps/backend/routers/...), or a shortened tail of a real path
 * (`shared/page-range.ts` for apps/frontend/src/app/shared/page-range.ts).
 * A reference is reported only when NO file or directory in the project ends
 * with it. That misses a path that moved to another place with the same tail,
 * and accepts that: a false "stale" on a good rule costs more trust than a
 * missed one.
 */

import { glob } from 'glob';
import type { StaleReference } from '../types/index.js';

const BACKTICKED = /`([^`\s]+)`/g;
const SEE_POINTER = /\bSee\s+([A-Za-z0-9_./-]+[A-Za-z0-9_/-])/g;
const SKIP_CHARS = /[*<>{}$|?#=]/;
const RENAME_NOTE = /\b(was|were|became|renamed|formerly|moved from|previously|used to be)\b/i;

function candidate(token: string): string | null {
  let ref = token.trim().replace(/[.,;:)]+$/, '');
  if (!ref.includes('/')) return null;
  if (SKIP_CHARS.test(ref)) return null;
  if (/^[a-z]+:\/\//i.test(ref)) return null; // URL
  if (ref.startsWith('/') || ref.startsWith('@') || ref.startsWith('~')) return null;
  if (ref.startsWith('./')) ref = ref.slice(2);
  if (ref.startsWith('../')) return null; // relative-up: ambiguous, leave alone
  const last = ref.endsWith('/') ? '' : ref.split('/').pop() ?? '';
  const isDir = ref.endsWith('/');
  // One-segment directories (`order/`, `restore/`) are as often storage key
  // prefixes or URL segments as repo directories; too noisy to check.
  if (isDir && ref.split('/').filter(Boolean).length < 2) return null;
  const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(last);
  if (!isDir && !hasExt) return null;
  return ref;
}

export function extractReferences(content: string): Array<{ line: number; reference: string }> {
  const found: Array<{ line: number; reference: string }> = [];
  const seen = new Set<string>();
  let inFence = false;
  content.split(/\r?\n/).forEach((raw, i) => {
    if (/^\s*(```|~~~)/.test(raw)) {
      inFence = !inFence;
      return;
    }
    // Code blocks hold examples, not pointers.
    if (inFence) return;
    // A rename note names the OLD path on purpose ("`a.py` became `b.py`",
    // "was `routers/catalog.py`"); flagging it would ask to delete history.
    if (RENAME_NOTE.test(raw)) return;
    for (const re of [BACKTICKED, SEE_POINTER]) {
      re.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) !== null) {
        const ref = candidate(m[1] ?? "");
        if (ref && !seen.has(`${i}:${ref}`)) {
          seen.add(`${i}:${ref}`);
          found.push({ line: i + 1, reference: ref });
        }
      }
    }
  });
  return found;
}

/**
 * Every file and directory in the project (posix, relative), for suffix
 * matching. Listed once per call: one glob beats one glob per reference.
 *
 * Pass DEFAULT_EXCLUDE_PATTERNS, NOT the project's excludePatterns: those
 * mean "find no READMEs here", not "these files do not exist". A project
 * excluding `**\/docs/**` still has docs a rule may point at.
 */
export async function listProjectPaths(projectRoot: string, excludePatterns: string[]): Promise<string[]> {
  // `mark` suffixes directories with '/'; `posix` keeps '/' on Windows too.
  return glob('**/*', { cwd: projectRoot, ignore: excludePatterns, dot: true, mark: true, posix: true });
}

/**
 * @param file - the convention file, relative to projectRoot (forward slashes)
 * @param content - its text
 * @param projectPaths - from listProjectPaths(); directories end in '/'
 */
export function findStaleReferences(
  file: string,
  content: string,
  projectPaths: string[]
): StaleReference[] {
  const stale: StaleReference[] = [];
  for (const { line, reference } of extractReferences(content)) {
    const isDir = reference.endsWith('/');
    const tail = reference.replace(/\/$/, '');
    const found = projectPaths.some((p) => {
      if (isDir !== p.endsWith('/')) return false;
      const bare = p.replace(/\/$/, '');
      return bare === tail || bare.endsWith('/' + tail);
    });
    if (!found) stale.push({ file, line, reference });
  }
  return stale;
}
