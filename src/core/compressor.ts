import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import type { CompressResult, CompressSuggestion } from '../types/index.js';
import { detectLineEnding, toLf, withLineEnding } from './lineEndings.js';
import { FENCE } from './rules.js';

/** After a negation or a comparison the word is the point: "not just X" without it says "not X". */
const unlessNegated = (word: string) =>
  new RegExp(`(?<!(?:\\b(?:not|never|nor|cannot|than|of)|n['’]t)[\\s*_]+)\\b${word}\\b`, 'gi');

/**
 * Filler pattern: [regex, replacement]
 * Replacement '' means remove the phrase entirely.
 * Order matters — more specific patterns first.
 */
const FILLER_PATTERNS: Array<[RegExp, string]> = [
  // Verbose phrases → shorter equivalents
  [/\bin order to\b/gi, 'to'],
  [/\bmake sure that\b/gi, 'ensure'],
  [/\bmake sure to\b/gi, 'ensure'],
  [/\bthe reason is because\b/gi, 'because'],
  [/\bthe reason was because\b/gi, 'because'],
  [/\bdue to the fact that\b/gi, 'because'],
  [/\bin the event that\b/gi, 'if'],
  [/\bat this point in time\b/gi, 'now'],
  [/\bat the present time\b/gi, 'now'],
  [/\ba large number of\b/gi, 'many'],
  [/\ba wide variety of\b/gi, 'various'],
  [/\bmake use of\b/gi, 'use'],
  [/\butili[sz]e\b/gi, 'use'],
  [/\bimplement a solution for\b/gi, 'fix'],

  // Remove-only phrases (no replacement)
  [/\bit is important to note that\b/gi, ''],
  [/\bit is worth noting that\b/gi, ''],
  [/\bit might be worth\b/gi, ''],
  [/\bit would be good to\b/gi, ''],
  [/\byou could consider\b/gi, ''],
  [/\byou may want to\b/gi, ''],
  [/\bplease note that\b/gi, ''],
  [/\bnote that\b/gi, ''],
  [/\byou should always\b/gi, ''],
  [/\balways remember to\b/gi, ''],
  [/\bremember to\b/gi, ''],
  [/\byou should\b/gi, ''],
  [/\bbasically\b/gi, ''],
  [/\bessentially\b/gi, ''],
  [/\bgenerally speaking\b/gi, ''],
  [/\bin general,? \b/gi, ''],
  [unlessNegated('just'), ''],
  [/\breally\b/gi, ''],
  [/\bactually\b/gi, ''],
  [unlessNegated('simply'), ''],
  [/\bfurthermore,? \b/gi, ''],
  [/\badditionally,? \b/gi, ''],
  [/\bin addition,? \b(?!to\b)/gi, ''],
  [/\bmoreover,? \b/gi, ''],
  // Openers only: "however long" and "make sure X" need the word
  [/\bhowever, \b/gi, ''],
  [/\bsure, \b/gi, ''],
  [/\bcertainly,? \b/gi, ''],
  [/\bof course,? \b/gi, ''],
  [/\bhappy to \b/gi, ''],
];

function isIndentedCode(line: string): boolean {
  return /^    /.test(line); // 4-space indent = code block in some MD flavours
}

/** Inline code, quoted text, or a word. */
const SPAN_OR_WORD = /(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)|"[^"]*"|“[^“”]*”|[^\s`"“]+/g;

/** A path, URL, file name or hyphenated word: `docs/just/`, `just-in-time`. */
const COMPOUND_WORD = /[/\\]|\w[-.@:]\w/;

/** The line with everything that must stay as written turned into zeros, same length, so no pattern matches there. */
function maskVerbatim(line: string): string {
  return line.replace(SPAN_OR_WORD, (text) =>
    /^[`"“]/.test(text) || COMPOUND_WORD.test(text) ? text.replace(/[\w\s]/g, '0') : text
  );
}

function replaceAt(text: string, matches: RegExpMatchArray[], replacement: string): string {
  let out = '';
  let from = 0;
  for (const match of matches) {
    out += text.slice(from, match.index) + replacement;
    from = match.index! + match[0].length;
  }
  return out + text.slice(from);
}

/**
 * Compress a single prose line. Returns null if line is unchanged.
 */
export function compressLine(line: string): { compressed: string; patterns: string[] } | null {
  const foundPatterns: string[] = [];
  let result = line;
  // Patterns are looked up in the masked line and applied to both, which keeps the two aligned.
  let masked = maskVerbatim(line);
  const apply = (pattern: RegExp, replacement: string): RegExpMatchArray[] => {
    const matches = [...masked.matchAll(pattern)];
    result = replaceAt(result, matches, replacement);
    masked = replaceAt(masked, matches, replacement);
    return matches;
  };

  for (const [pattern, replacement] of FILLER_PATTERNS) {
    const [match] = apply(pattern, replacement);
    if (match) foundPatterns.push(match[0]);
  }

  // Clean up multiple spaces left by removals
  apply(/  +/g, ' ');
  result = result.trim();

  // Restore original indentation (leading whitespace)
  const leadingWhitespace = line.match(/^(\s*)/)?.[1] ?? '';
  if (leadingWhitespace && !result.startsWith(leadingWhitespace)) {
    result = leadingWhitespace + result.trimStart();
  }

  if (foundPatterns.length === 0 || result === line) return null;

  return { compressed: result, patterns: foundPatterns };
}

/**
 * Compress the prose lines of a README. Code blocks, indented code and headings
 * pass through. validate reports the same `changes` as filler language.
 */
export function compressLines(lines: string[]): { lines: string[]; changes: CompressSuggestion[] } {
  const changes: CompressSuggestion[] = [];
  let inFence = false;
  const compressed = lines.map((line, i) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return line;
    }
    if (inFence || isIndentedCode(line) || /^\s*#{1,6}\s/.test(line)) return line;

    const result = compressLine(line);
    if (!result) return line;
    changes.push({
      line: i + 1,
      original: line.trim(),
      compressed: result.compressed.trim(),
      patterns: result.patterns,
    });
    return result.compressed;
  });
  return { lines: compressed, changes };
}

/**
 * Estimate token count (word-based approximation, same as validator)
 */
function estimateTokens(content: string): number {
  const words = content.split(/\s+/).filter((w) => w.length > 0).length;
  return Math.round(words * 1.3);
}

/**
 * ReadmeCompressor - Deterministic compression of AI_README.md prose sections.
 *
 * Rules:
 * - Code blocks (fenced or indented) are NEVER modified.
 * - Inline code, quoted text, paths and URLs are NEVER modified.
 * - Headings are passed through unchanged.
 * - Only prose lines are compressed using FILLER_PATTERNS.
 */
export class ReadmeCompressor {
  /**
   * Compress a README file in-place.
   *
   * @param readmePath - Absolute path to the AI_README.md file
   * @param dryRun - If true, compute result but do NOT write the file
   * @returns CompressResult with before/after stats
   */
  async compress(readmePath: string, dryRun = false): Promise<CompressResult> {
    if (!existsSync(readmePath)) {
      throw new Error(`File not found: ${readmePath}`);
    }

    const originalContent = await readFile(readmePath, 'utf-8');
    const { lines, changes } = compressLines(toLf(originalContent).split('\n'));
    const compressedContent = withLineEnding(lines.join('\n'), detectLineEnding(originalContent));
    const tokensBefore = estimateTokens(originalContent);
    const tokensAfter = estimateTokens(compressedContent);
    const reductionPercent =
      tokensBefore > 0 ? Math.round(((tokensBefore - tokensAfter) / tokensBefore) * 100) : 0;

    if (!dryRun && changes.length > 0) {
      await writeFile(readmePath, compressedContent, 'utf-8');
    }

    return {
      readmePath,
      originalContent,
      compressedContent,
      tokensBefore,
      tokensAfter,
      reductionPercent,
      changes,
      written: !dryRun && changes.length > 0,
    };
  }
}
