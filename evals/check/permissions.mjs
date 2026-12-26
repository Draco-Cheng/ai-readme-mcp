/**
 * Stands in for the person at the keyboard: looking is fine, nothing else. It has to answer, because
 * after one refused command Claude gives up on git and judges without the diff.
 *
 * It prevents accidents, it is no sandbox. An eval runs the code of a ref: only use refs you trust.
 */
const TOOLS = /^(Read|Glob|Grep|Skill)$|__(get|validate|discover)_/;

export async function canUseTool(tool, input) {
  if (TOOLS.test(tool) || (tool === 'Bash' && onlyLooks(input.command))) return { behavior: 'allow', updatedInput: input };
  return { behavior: 'deny', message: 'Not available here. Use git and the file tools, and change nothing.' };
}

export function onlyLooks(bash) {
  try {
    return commandsIn(bash).every(looks);
  } catch {
    return false;
  }
}

const PLAIN = 'cd pwd echo cat nl head tail grep ls stat wc cut tr basename dirname diff test [ [[ true done fi }'.split(' ');
const KEYWORDS = ['if', 'elif', 'while', 'until', 'then', 'else', 'do', '!', '{'];
const NAME = /^(?:[a-z]\w*|[A-Z]|BASE)$/; // Not PATH and the like.
const GIT_READS = 'diff log show status merge-base rev-parse rev-list ls-files ls-tree grep blame cat-file'.split(' ');
const GIT_FORMS = {
  fetch: ['-q', '--quiet', 'origin', 'main'],
  branch: ['-a', '-r', '-v', '-vv', '--all', '--list', '--show-current'],
  remote: ['-v', 'show', 'get-url', 'origin'],
  'symbolic-ref': ['-q', '--short', 'refs/remotes/origin/HEAD'],
};
const none = (args, pattern) => !args.some((arg) => pattern.test(arg));

/** Commands that can also write or start a program, each with a test for the arguments that do not. */
const CAREFUL = {
  git: ([name, ...args]) => {
    if (name === '--no-pager') return CAREFUL.git(args);
    if (name === '-C') return CAREFUL.git(args.slice(1));
    if (GIT_READS.includes(name)) return none(args, /^-\w*O|^--(?:o[up]|ext|textc)/);
    return Object.hasOwn(GIT_FORMS, name) && args.every((arg) => GIT_FORMS[name].includes(arg));
  },
  sed: ([flag, script, ...files]) => flag === '-n' && /^[\d,$;p ]+$/.test(script) && none(files, /^-/),
  awk: (args) => none(args, /system|getline|[|@]|print[^}]*>|^-(?![Fv])/),
  find: (args) => none(args, /^-(?:exec|ok|delete|fprint|fls)/),
  sort: (args) => none(args, /^-\w*o|^--(?:o|c)/),
  uniq: (args) => args.every((arg) => arg.startsWith('-')),
  printf: ([format]) => !format?.startsWith('-'),
  xargs: (args) => looks(args.slice(args.findIndex((arg) => !arg.startsWith('-')))),
  for: ([name]) => NAME.test(name),
  read: (args) => args.every((arg) => arg.startsWith('-') || NAME.test(arg)),
};

function looks([first, ...rest]) {
  if (first === undefined) return true;
  const [, variable] = first.match(/^(\w+)\+?=/) ?? [];
  if (KEYWORDS.includes(first) || NAME.test(variable ?? '')) return looks(rest);
  return PLAIN.includes(first) || (Object.hasOwn(CAREFUL, first) && CAREFUL[first](rest));
}

/**
 * The words of every simple command in it, also of those inside $( ).
 * Throws on what it cannot read: files written, here-documents, functions, backticks.
 */
function commandsIn(bash) {
  const commands = [];
  let at = 0;
  const next = (pattern) => {
    pattern.lastIndex = at;
    const [found] = pattern.exec(bash) ?? [];
    if (found !== undefined) at += found.length;
    return found;
  };

  /** Reads up to the closing bracket, or to the end. */
  function read(close) {
    let words = [];
    let word;
    const add = (text) => (word = (word ?? '') + text);
    const endWord = () => {
      if (word !== undefined) words.push(word);
      word = undefined;
    };
    const endCommand = () => {
      endWord();
      commands.push(words);
      words = [];
    };
    let quoted = false;
    for (;;) {
      if (at >= bash.length) {
        if (close || quoted) throw new Error('Not closed');
        return endCommand();
      }
      if (next(/\\\r?\n/y)) continue;
      if (next(/\$(?:\(\(|\{[\s|])/y)) fail(); // Can hold commands too.
      if (next(/\$\(/y)) {
        read(')');
        add('$()');
      } else if (quoted) {
        if (next(/"/y)) quoted = false;
        else add(next(/\\[^]|[^`]/y) ?? fail());
      } else if (next(/"/y)) {
        add('');
        quoted = true;
      } else if (next(/[ \t\r]+/y)) endWord();
      else if (next(/[;&|\n]/y)) endCommand();
      else if (word === undefined && next(/#.*|\d(?=>)/y)) continue;
      else if (close && next(/\)/y)) return endCommand();
      else if (word === undefined && words.every((w) => KEYWORDS.includes(w)) && next(/\(/y)) read(')');
      else if (next(/<\(/y)) {
        read(')');
        add('<()');
      } else if (next(/<(?![<(])/y)) endWord();
      else if (next(/>(?:&[12]|\s*\/dev\/null)(?=[\s;&|)]|$)/y)) endWord();
      else add(next(/'[^']*'/y)?.slice(1, -1) ?? next(/\\[^]/y)?.[1] ?? next(/\$(?!['"(])|[^\s'"`$<>()\\]/y) ?? fail());
    }
  }

  read();
  return commands;
}

function fail() {
  throw new Error('Cannot read this');
}
