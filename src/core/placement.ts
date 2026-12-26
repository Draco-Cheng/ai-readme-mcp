/**
 * What directory inheritance gets wrong, and what it costs.
 *
 * A file loads the AI_READMEs in its own directory and above. That leaves three
 * gaps this module covers:
 *   - A rule that ties two directories together is recorded on one side only, and
 *     the other side never loads it. Writing it on both sides is worse: the copies
 *     drift apart. So it is recorded once, naming the other side's path, and
 *     findCrossReferences brings it to whoever edits that path.
 *   - A rule about a field ("`Booking.total` never changes after payment") stands
 *     beside the model, while the code that sets the field can be anywhere.
 *   - Every rule in a parent is paid for by every directory below it, which no
 *     per-file budget shows. measureContexts adds up what an edit really loads.
 *
 * All paths are relative to projectRoot, with forward slashes; '.' is the root.
 */

import { existsSync } from 'fs';
import { basename, dirname, join } from 'path';
import type { ContextWeight, CrossReference, MisplacedSection, ReadmeEntry } from '../types/index.js';
import { FENCE, parseRules } from './rules.js';

type ReadmeText = Pick<ReadmeEntry, 'path' | 'content'>;

/** True when `path` is `dir` or lies under it. */
export function covers(dir: string, path: string): boolean {
  return dir === '.' || path === dir || path.startsWith(`${dir}/`);
}

/** `dir` and each directory above it, nearest first, ending with the root '.'. */
function ancestry(dir: string): string[] {
  const parts = dir === '.' ? [] : dir.split('/');
  return [...parts.map((_, i) => parts.slice(0, parts.length - i).join('/')), '.'];
}

// The lookbehinds keep these linear: without one, a 100 KB word is rescanned from
// every character, which takes 20 seconds.
const PATH_TOKEN = /(?<![\w@.-])[\w@.-]+(?:\/[\w@.-]+)+/g;
const TRAILING_DOTS = /(?<!\.)\.+$/;
const hasExtension = (path: string) => /\.[A-Za-z0-9]{1,8}$/.test(path);

/** Text without its code blocks: they hold examples, not pointers. */
function withoutCode(text: string): string {
  let inFence = false;
  const kept = text.split('\n').filter((line) => {
    const fence = FENCE.test(line);
    if (fence) inFence = !inFence;
    return !fence && !inFence;
  });
  return kept.join('\n');
}

function pathsIn(text: string): string[] {
  return (withoutCode(text).match(PATH_TOKEN) ?? [])
    .map((token) => token.replace(/^\.\//, '').replace(TRAILING_DOTS, ''))
    // "See x/AI_README.md" is a pointer between READMEs, not a rule about that file.
    .filter((token) => token.includes('/') && !token.startsWith('..') && !/AI_README\.md$/i.test(token));
}

/**
 * READMEs write paths relative to whatever reads naturally. One that exists
 * relative to the README's directory, or to a directory above it, means that path
 * and nothing else. Null when none does: then it is a shortened tail
 * (`shared/dates.ts`) and means any path ending that way, which is what
 * "duplicated in the other app" relies on.
 */
function resolveNearby(reference: string, readmeDir: string, projectRoot: string): string | null {
  for (const dir of ancestry(readmeDir)) {
    const full = dir === '.' ? reference : `${dir}/${reference}`;
    if (existsSync(join(projectRoot, full))) return full;
  }
  return null;
}

/** Does `reference`, written in a README in `readmeDir`, mean `target` or a directory holding it? */
function refersTo(reference: string, readmeDir: string, target: string, projectRoot: string): boolean {
  if (!`/${target}/`.includes(`/${reference}/`)) return false;
  const full = resolveNearby(reference, readmeDir, projectRoot);
  return full === null || covers(full, target);
}

const CODE_SPAN = /`[^`\n]+`/g;
/** `Booking.total`, not a method call. */
const NAMED_FIELD = /\b([A-Z]\w*)\.([A-Za-z_]\w*)\b(?!\s*\()/g;
/** `booking.total = `, also `+=` and the like. Not `==`, `<=` or `=>`. */
const SET_FIELD = /\b([A-Za-z_]\w*)!?(?:\.|->)([A-Za-z_]\w*)\s*(?:[-+*/%&|^]|\*\*|\/\/|<<|>>>?|&&|\|\||\?\?)?=(?![=>~])/g;

/** One spelling for a type and what is named after it: NewBooking, newBooking and new_booking. */
const snakeCase = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** The fields a source file sets, as `new_booking.total`: the field is spelled as in the code. */
export function fieldsSetIn(source: string): Set<string> {
  return new Set([...source.matchAll(SET_FIELD)].map(([, object, field]) => `${snakeCase(object!)}.${field}`));
}

/** The fields a rule names in code spans that one of the files sets, and those files. */
function findSetters(rule: string, files: string[], fieldsSet: Map<string, Set<string>>) {
  const fields = new Set<string>();
  const names = new Set<string>();
  const spans = (withoutCode(rule).match(CODE_SPAN) ?? []).join(' ');
  for (const [field, type, name] of spans.matchAll(NAMED_FIELD)) {
    for (const file of files) {
      // `new_booking.total` is a Booking's, `rebooking.total` is not.
      if (![...(fieldsSet.get(file) ?? [])].some((set) => `_${set}`.endsWith(`_${snakeCase(type!)}.${name}`))) continue;
      fields.add(field);
      names.add(file);
    }
  }
  return { fields: [...fields], names: [...names] };
}

/**
 * The project a README belongs to: the nearest directory above it that is its own
 * repository (a submodule, a nested clone) or a vendored package, else the root.
 * Its authors are not this project's, and the paths it writes mean its own files.
 */
function projectOf(readmeDir: string, projectRoot: string): string {
  const isOwnProject = (dir: string) =>
    existsSync(join(projectRoot, dir, '.git')) || /^(vendor|third[_-]party)$/i.test(basename(dirname(dir)));
  return ancestry(readmeDir).find((dir) => dir === '.' || isOwnProject(dir))!;
}

/** "See shared/excel.ts." and nothing else. */
function isPointer(text: string): boolean {
  const [see, ...rest] = text.replace(/^[-*+]\s+/, '').trim().split(/[\s,]+/);
  return /^see:?$/i.test(see ?? '') && rest.every((word) => /[./`]/.test(word) || word === 'and');
}

/**
 * Rules in READMEs that do NOT load for a target, but name it.
 *
 * A rule names a target by its file path. All rules of a section apply when its
 * heading names the target ("## Form rules (pages/form)"; a directory counts
 * here) or a pointer line in it does ("## Excel" ... "See shared/excel.ts.").
 * A directory inside a rule does not count: "the API is `apps/backend`" would
 * reach every backend file. A submodule or vendored package only speaks for its
 * own files.
 *
 * With `fieldsSet`, a rule that names `Booking.total` also counts for a file that
 * sets that field of a booking. Only `Type.field`: matching every identifier in a
 * rule lists far too many. See docs/DESIGN_DECISIONS.md, Decision 004.
 *
 * @param targets - files (or directories) being edited
 * @param fieldsSet - per target, what fieldsSetIn() found in it
 */
export function findCrossReferences(
  targets: string[],
  readmes: ReadmeText[],
  projectRoot: string,
  fieldsSet: Map<string, Set<string>> = new Map()
): CrossReference[] {
  const found: CrossReference[] = [];
  for (const { path, content } of readmes) {
    const dir = dirname(path);
    const project = projectOf(dir, projectRoot);
    const outside = targets.filter((t) => !covers(dir, t) && covers(project, t));
    if (outside.length === 0) continue;
    const rules = parseRules(content ?? '');
    const pointers = rules.filter((rule) => rule.section && isPointer(rule.text));
    for (const rule of rules) {
      if (isPointer(rule.text)) continue;
      const inSection = pointers.filter((p) => p.section === rule.section).map((p) => p.text);
      const references = [
        ...[rule.text, ...inSection].flatMap(pathsIn).filter(hasExtension),
        ...pathsIn(rule.section),
      ];
      const names = outside.filter((t) => references.some((ref) => refersTo(ref, dir, t, projectRoot)));
      if (names.length > 0) {
        found.push({ ...rule, path, names });
        continue;
      }
      const setters = findSetters(rule.text, outside, fieldsSet);
      if (setters.fields.length > 0) found.push({ ...rule, path, ...setters });
    }
  }
  return found;
}

/**
 * As markdown: README and section once, then each rule with its line, as
 * formatDiffRules does. Says which rule wins, because a README elsewhere must not
 * overrule the ones that load for the file, and is the likelier one to be outdated.
 */
export function renderCrossReferences(references: CrossReference[], options: { names: boolean }): string {
  const out = [
    'Written in READMEs of other directories, which do not load here: a change here may need one there. ' +
      'If one contradicts a rule above, follow the rule above and report the contradiction.',
  ];
  const list = (items: string[]) => items.map((item) => `\`${item}\``).join(', ');
  let group = '';
  for (const { path, section, names, fields, line, text } of references) {
    const what = fields ? `${list(fields)}, set in ${list(names)}` : list(names);
    const named = options.names ? ` (names ${what})` : '';
    const heading = `#### ${path}${section ? ` › ${section}` : ''}${named}`;
    if (heading !== group) out.push(heading);
    group = heading;
    out.push(`[L${line}] ${text}`);
  }
  return out.join('\n');
}

/** "## Kept in sync with apps/web/shared" ties two places; either side may hold it. */
const TIES_TWO_PLACES = /\b(sync\w*|shared|contracts?|with|between|mirrors?|cross)\b|↔/i;

/**
 * Sections about a directory that has its own AI_README elsewhere. Two READMEs on
 * one subject is how contradictions start: whoever edits that directory records
 * new rules beside it, and the section here goes stale unseen.
 */
export function findMisplacedSections(readmes: ReadmeText[], projectRoot: string): MisplacedSection[] {
  const homes = readmes.map((r) => ({ path: r.path, dir: dirname(r.path) }));
  const found: MisplacedSection[] = [];
  for (const { path, content } of readmes) {
    const dir = dirname(path);
    let inFence = false;
    (content ?? '').split(/\r?\n/).forEach((line, i) => {
      if (FENCE.test(line)) inFence = !inFence;
      if (inFence || !/^#{2,6}\s/.test(line) || TIES_TWO_PLACES.test(line)) return;
      for (const reference of pathsIn(line)) {
        const named = hasExtension(reference) ? dirname(reference) : reference;
        if (!named.includes('/')) continue; // one segment (`media`) fits too many directories
        const full = resolveNearby(named, dir, projectRoot);
        const matches = homes.filter((h) => (full === null ? h.dir.endsWith(`/${named}`) : h.dir === full));
        const [home] = matches;
        // More than one directory ends that way: no telling which is meant.
        if (!home || matches.length > 1) continue;
        if (covers(dir, home.dir) || covers(home.dir, dir)) continue;
        found.push({ path, line: i + 1, heading: line.trim(), home: home.path });
        return;
      }
    });
  }
  return found;
}

/** Tokens an edit in each README's directory loads, heaviest first. */
export function measureContexts(readmes: Array<{ path: string; tokens: number }>): ContextWeight[] {
  return readmes
    .map(({ path }) => {
      const dir = dirname(path);
      const loaded = readmes
        .filter((r) => covers(dirname(r.path), dir))
        .sort((a, b) => a.path.split('/').length - b.path.split('/').length);
      return { dir, tokens: loaded.reduce((sum, r) => sum + r.tokens, 0), readmes: loaded };
    })
    .sort((a, b) => b.tokens - a.tokens);
}
