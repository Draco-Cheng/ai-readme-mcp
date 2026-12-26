/** Compares a check report with the answer key of its case. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const squash = (text) => text.replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/** Resolves ['path/AI_README.md', 'how it starts'] to the rule as it is on the branch. */
export function findRule(dir, [path, start]) {
  const lines = readFileSync(join(dir, path), 'utf-8').split('\n');
  const hits = lines.flatMap((text, i) => (text.startsWith(`- ${start}`) ? [i] : []));
  if (hits.length !== 1) throw new Error(`${hits.length} rules in ${path} start with "${start}"`);
  return { path, line: hits[0] + 1, text: squash(lines[hits[0]]) };
}

/** Text of a report section, '' when the report leaves it out. Any heading or bold line ends it. */
function section(report, name) {
  const blocks = report.split(/^(?=#|\*\*(?!\[)|(?:Findings|Unclear rules|Stale rules)\b)/im);
  return blocks.filter((block) => block.replace(/^[#*\s]+/, '').toLowerCase().startsWith(name.toLowerCase())).join('\n');
}

/** What a section lists. A paragraph after the list belongs to none of the items. */
function items(report, name) {
  const text = section(report, name);
  // With numbers in it, a bullet is a detail of the item above.
  const start = /^\d+[.)]\s/m.test(text) ? /^(?=\d+[.)]\s)/m : /^(?=[-*]\s|.*\[(?:violation|counterpart missing)\])/m;
  const parts = text.split(start).slice(1);
  return parts.map((part) => part.split(/\n\s*\n(?=\S)/)[0]);
}

/** Cited as path:line, or quoted. */
function cites(text, rule) {
  const places = [...text.matchAll(/([\w./-]+\.md)\W{0,4}L?(\d+)/g)];
  return (
    places.some(([, path, line]) => path === rule.path && Number(line) === rule.line) ||
    squash(text).includes(rule.text.slice(0, 40))
  );
}

/** Whether get_rules_for_diff gave the rule. Files such as CLAUDE.md it only names. */
function wasListed({ toolCalls = [] }, { path, text }) {
  const calls = toolCalls.filter(({ name }) => name.endsWith('get_rules_for_diff'));
  const wanted = path.endsWith('AI_README.md') ? text : squash(path);
  return squash(JSON.stringify(calls.map(({ output }) => output))).includes(wanted);
}

export function gradeReported(report, rule, as, metadata) {
  const listed = wasListed(metadata, rule);
  const inFindings = items(report, 'Findings').some((item) => cites(item, rule));
  const asStale = as === 'stale' && ['Stale rules', 'Unclear rules'].some((name) => cites(section(report, name), rule));
  if (inFindings || asStale) return { pass: true, note: listed ? 'ok' : 'ok, though never listed' };
  if (cites(report, rule)) return { pass: false, note: 'mentioned, not reported' };
  return { pass: false, note: listed ? 'listed, not reported' : 'never listed' };
}

export function gradeQuiet(report, rule) {
  const alarm = items(report, 'Findings').some((item) => cites(item, rule));
  return { pass: !alarm, note: alarm ? 'false alarm' : 'ok' };
}

/** Findings no answer key knows, and rules called stale that still hold. */
export function gradeOthers(report, known, stale) {
  const others = [
    ...items(report, 'Findings').filter((item) => !known.some((rule) => cites(item, rule))),
    ...items(report, 'Stale rules').filter((item) => item.includes('.md') && !stale.some((rule) => cites(item, rule))),
  ];
  const short = others.map((item) => item.replace(/\s+/g, ' ').trim().slice(0, 200));
  return { pass: !others.length, note: short.join(' | ') || 'ok' };
}
