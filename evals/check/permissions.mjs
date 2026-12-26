/**
 * Stands in for the person at the keyboard: looking is fine, nothing else.
 * It has to answer. One refused command and Claude gives up on git, then judges without the diff.
 */
const TOOLS = /^(Read|Glob|Grep|Skill)$|__(get|validate|discover)_/;

const GIT =
  'fetch|diff|log|show|status|branch|merge-base|rev-parse|rev-list|ls-files|ls-tree|grep|blame|remote|symbolic-ref|for-each-ref|cat-file';
const COMMANDS = [
  String.raw`git (?:--no-pager |-C \S+ )*(?:${GIT})\b`,
  String.raw`(?:cd|pwd|echo|printf|cat|nl|head|tail|sed -n|awk|grep|rg|diff|ls|tree|stat|wc|sort|uniq|tr|cut|basename|dirname|read|test|true)\b`,
  String.raw`find\b(?!.*\s-(?:exec|ok|delete|fprint|fls))`,
  String.raw`\[ `,
];
const BEFORE = String.raw`(?:[({!]\s*|(?:if|elif|while|until|then|else|do|xargs(?:\s+-\S+)*)\s+)*`;
const RUNS_NOTHING = String.raw`for \w+ in\b|(?:done|fi)\b|\w+=\S*$|[#)}]`;
const LOOKS = new RegExp(`^${BEFORE}(?:${[...COMMANDS, RUNS_NOTHING].join('|')})`);

export async function canUseTool(tool, input) {
  if (TOOLS.test(tool) || (tool === 'Bash' && onlyLooks(input.command))) return { behavior: 'allow', updatedInput: input };
  return { behavior: 'deny', message: 'Not available here. Use git and the file tools, and change nothing.' };
}

export function onlyLooks(command) {
  if (/\bawk\b.*(?:system|getline|print[^'"]*>)/.test(command)) return false;
  const bare = command
    .replace(/\\\r?\n/g, ' ')
    // What is quoted is text, unless the shell runs it.
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, (quoted) => (/^"[^]*(\$\(|`)/.test(quoted) ? quoted.slice(1, -1) : '""'))
    .replace(/\d?>&\d|[&\d]?>\s*\/dev\/null/g, '');
  const parts = bare.split(/[&|;\n`]+|[$<]\(/).map((part) => part.trim());
  return !bare.includes('>') && parts.every((part) => !part || LOOKS.test(part));
}
