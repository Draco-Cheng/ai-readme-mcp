/**
 * Split an AI_README into rules.
 *
 * A rule is the unit a diff is checked against, and the format already
 * defines it: one top-level `- ` bullet is one fact (see the writing guide).
 * Indented lines and nested bullets belong to the bullet above them. Prose
 * paragraphs and tables outside any bullet are kept as rules too -- an intro
 * line like "features span layers by design, do NOT regroup" is a rule even
 * though it is not bulleted.
 *
 * Deterministic text processing only, no LLM, like the compressor.
 */

import type { ReadmeRule } from '../types/index.js';

const HEADING = /^(#{1,6})\s+(.*)$/;
const TOP_BULLET = /^[-*+]\s+/;
/** A line that opens or closes a code block. */
export const FENCE = /^\s*(```|~~~)/;

export function parseRules(content: string): ReadmeRule[] {
  const rules: ReadmeRule[] = [];
  const lines = content.split(/\r?\n/);

  let section = '';
  let current: { line: number; section: string; lines: string[]; kind: 'bullet' | 'paragraph' } | null =
    null;
  let inFence = false;

  const flush = () => {
    if (current) {
      const text = current.lines.join('\n').trimEnd();
      if (text.trim()) rules.push({ line: current.line, section: current.section, text });
    }
    current = null;
  };

  lines.forEach((raw, i) => {
    const lineNo = i + 1;

    // A fenced block belongs to whatever rule it sits in; its lines are never
    // headings or bullets, whatever they look like.
    if (FENCE.test(raw)) {
      inFence = !inFence;
      if (!current) current = { line: lineNo, section, lines: [], kind: 'paragraph' };
      current.lines.push(raw);
      return;
    }
    if (inFence) {
      current!.lines.push(raw);
      return;
    }

    const heading = HEADING.exec(raw);
    if (heading) {
      flush();
      // The H1 is the file's title, not a scope narrower than the file.
      section = (heading[1] ?? '').length === 1 ? '' : (heading[2] ?? '').trim();
      return;
    }

    if (!raw.trim()) {
      // A blank line ends a paragraph. A bullet survives it only if the next
      // non-blank line is indented (a lazy continuation); the next line decides.
      if (current?.kind === 'paragraph') flush();
      return;
    }

    if (TOP_BULLET.test(raw)) {
      flush();
      current = { line: lineNo, section, lines: [raw], kind: 'bullet' };
      return;
    }

    const indented = /^\s+/.test(raw);
    if (current && (indented || current.kind === 'paragraph')) {
      current.lines.push(raw);
      return;
    }

    // Unindented prose after a bullet, or the first prose line of a block.
    flush();
    current = { line: lineNo, section, lines: [raw], kind: 'paragraph' };
  });

  flush();
  return rules;
}
