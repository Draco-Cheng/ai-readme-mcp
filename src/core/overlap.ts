/**
 * Find rules in different AI_READMEs that are about the same thing.
 *
 * The validator reads one file at a time, so nothing noticed a rule recorded
 * twice, or a new rule contradicting an old one in another directory. Real
 * case: a form's rule was written in a sibling directory's README. Months later
 * the opposite rule was recorded beside the form. The writer never saw the old
 * one, because that README does not load for the form, and both stayed.
 *
 * No LLM: this only finds pairs that share their distinctive terms. Whether a
 * pair is a duplicate, a contradiction or a coincidence is the host model's call.
 *
 * Terms are weighted by rarity across the project's rules. Plain word overlap
 * ranks "see X for details" pairs above real matches; a shared `httpErrors` found
 * in two rules out of a thousand is what identifies a subject.
 */

import { dirname } from 'path';
import type { ReadmeEntry, RuleLocation, RuleOverlap } from '../types/index.js';
import { covers } from './placement.js';
import { FENCE, parseRules } from './rules.js';

type ReadmeText = Pick<ReadmeEntry, 'path' | 'content'>;

/** Share of the shorter rule's weight that must be shared. */
const DUPLICATE_CONTAINMENT = 0.6;
const RELATED_CONTAINMENT = 0.5;
/** Shared weight, in units of "one term found in only two rules". */
const DUPLICATE_WEIGHT = 2.5;
const RELATED_WEIGHT = 1.9;

const STOP_WORDS = new Set(
  ('a an and are as at be both but by do does else for from if in into is it its must never no not of ' +
    'on one only or see so than that the then this to use used via was were when with always').split(' ')
);
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;
/** Pointers to other READMEs are navigation, not what a rule is about. */
const README_POINTER = /(?<![\w./-])[\w./-]*AI_README\.md/gi;
/**
 * A path is one term: `packages/types` and `packages/types/src/money.ts` share
 * words, not a subject. The lookbehind and the bounds keep it linear on a very
 * long line, as in placement.ts.
 */
const PATH = /`[^`\s/]*\/[^`\s]*`|(?<![\w@.-])[\w@.-]+(?:\/[\w@.-]+){1,30}\.[a-z]\w{0,7}\b/g;

/** CJK has no spaces between words, so compare overlapping character pairs. */
function characterPairs(run: string): string {
  const chars = [...run];
  return ` ${chars.slice(1).map((c, i) => chars[i] + c).join(' ')} `;
}

function termsOf(text: string): Set<string> {
  const lower = text.toLowerCase();
  const paths = (lower.match(PATH) ?? []).map((path) => path.replace(/`/g, ''));
  const words = (lower.replace(PATH, ' ').replace(CJK_RUN, characterPairs).match(/[\p{L}\p{N}_]+/gu) ?? [])
    .filter((w) => w.length > 1 && !STOP_WORDS.has(w))
    .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w));
  return new Set([...paths, ...words]);
}

interface IndexedRule extends RuleLocation {
  dir: string;
  /** Text without README pointers */
  body: string;
  terms: Set<string>;
  /** Total weight of its terms */
  weight: number;
}

interface RuleIndex {
  rules: IndexedRule[];
  weightOf: (term: string) => number;
}

function indexRules(readmes: ReadmeText[]): RuleIndex {
  const rules: IndexedRule[] = [];
  for (const { path, content } of readmes) {
    for (const rule of parseRules(content ?? '')) {
      // Not rules: the intro line describes the directory (a parent describing it
      // too is normal), and a code block is an example.
      if (FENCE.test(rule.text) || (!rule.section && !/^[-*+]\s/.test(rule.text))) continue;
      const body = rule.text.replace(README_POINTER, ' ');
      rules.push({ path, dir: dirname(path), line: rule.line, text: rule.text, body, terms: termsOf(body), weight: 0 });
    }
  }

  const frequency = new Map<string, number>();
  for (const rule of rules) {
    for (const term of rule.terms) frequency.set(term, (frequency.get(term) ?? 0) + 1);
  }
  // Scaled so a term found in exactly two rules weighs 1 in any project size;
  // otherwise one threshold could not serve both 50 rules and 1000.
  const total = rules.length + 1;
  const weightOf = (term: string) =>
    Math.min(1, Math.log(total / (frequency.get(term) ?? 1)) / Math.log(total / 2));
  for (const rule of rules) {
    for (const term of rule.terms) rule.weight += weightOf(term);
  }
  return { rules, weightOf };
}

/**
 * A rule's first code span names its subject. Two rules can share all their
 * wording and still be separate facts ("`LOG_DIR` = ... adjust if moved" /
 * "`CACHE_DIR` = ... adjust if moved"): neither mentions the other's subject.
 */
function sameSubject(a: IndexedRule, b: IndexedRule): boolean {
  const first = (rule: IndexedRule) => /`([^`]+)`/.exec(rule.body)?.[1];
  const [spanA, spanB] = [first(a), first(b)];
  return !spanA || !spanB || b.body.includes(spanA) || a.body.includes(spanB);
}

/** How much of the shorter rule the other one repeats (0..1), or 0 below minWeight. */
function similarity(a: IndexedRule, b: IndexedRule, weightOf: RuleIndex['weightOf'], minWeight: number): number {
  let shared = 0;
  for (const term of a.terms) if (b.terms.has(term)) shared += weightOf(term);
  if (shared < minWeight || !sameSubject(a, b)) return 0;
  return shared / Math.min(a.weight, b.weight);
}

const locate = ({ path, line, text }: IndexedRule): RuleLocation => ({ path, line, text });

/**
 * Rules a README repeats from a README above it.
 *
 * Only ancestor/descendant pairs: those two files ALWAYS load together, so the
 * second copy is waste by definition. Copies in sibling directories each reach a
 * different set of files and are often deliberate, so they are not reported.
 */
export function findDuplicateRules(readmes: ReadmeText[]): RuleOverlap[] {
  const { rules, weightOf } = indexRules(readmes);
  const found: RuleOverlap[] = [];
  for (const rule of rules) {
    let best: IndexedRule | null = null;
    let bestScore = 0;
    for (const above of rules) {
      if (above.dir === rule.dir || !covers(above.dir, rule.dir)) continue;
      const score = similarity(rule, above, weightOf, DUPLICATE_WEIGHT);
      if (score >= DUPLICATE_CONTAINMENT && score > bestScore) {
        best = above;
        bestScore = score;
      }
    }
    if (best) found.push({ rule: locate(rule), other: locate(best) });
  }
  return found;
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * Rules elsewhere on the same subject as the ones an edit just added to `path`,
 * closest match first. Looser than findDuplicateRules, and across the whole
 * project: this is where a contradiction with a README the writer never loaded
 * shows up.
 *
 * @param readmes - every README, with the edit already applied
 * @param before - content of `path` before the edit ('' for a new file)
 */
export function findRelatedRules(readmes: ReadmeText[], path: string, before: string): RuleOverlap[] {
  const { rules, weightOf } = indexRules(readmes);
  // Any case: the caller may spell the file name differently from the disk.
  const isEdited = (rule: IndexedRule) => rule.path.toLowerCase() === path.toLowerCase();
  const known = new Set(parseRules(before).map((r) => squash(r.text)));
  const added = rules.filter((r) => isEdited(r) && !known.has(squash(r.text)));
  const others = rules.filter((r) => !isEdited(r));

  const scored: Array<RuleOverlap & { score: number }> = [];
  for (const rule of added) {
    for (const other of others) {
      const score = similarity(rule, other, weightOf, RELATED_WEIGHT);
      if (score >= RELATED_CONTAINMENT) scored.push({ rule: locate(rule), other: locate(other), score });
    }
  }
  return scored.sort((a, b) => b.score - a.score).map(({ rule, other }) => ({ rule, other }));
}

const MAX_SHOWN = 5;
const excerpt = (text: string) => {
  const line = squash(text.replace(/^[-*+]\s+/, ''));
  return line.length > 220 ? `${line.slice(0, 220)}...` : line;
};

/** The note update_ai_readme appends, or '' when nothing is related. */
export function renderRelatedRules(related: RuleOverlap[]): string {
  if (related.length === 0) return '';
  const shown = related
    .slice(0, MAX_SHOWN)
    .map(({ rule, other }) => `  - ${other.path}:${other.line} "${excerpt(other.text)}"\n    yours, line ${rule.line}: "${excerpt(rule.text)}"`);
  const more = related.length > MAX_SHOWN ? `\n  ... and ${related.length - MAX_SHOWN} more` : '';
  return (
    `\n\n🔎 Already recorded elsewhere on the same subject. Check each before you continue:\n${shown.join('\n')}${more}\n` +
    `Contradicts yours → fix or delete the outdated one now. Same fact → keep ONE copy, in the README closest to the files it governs. Unrelated → ignore.`
  );
}
