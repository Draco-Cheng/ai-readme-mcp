/**
 * Stands in for the person at the keyboard: looking is fine, nothing else. It has to answer, because
 * after one refused command Claude gives up on git and judges without the diff.
 *
 * It knows the commands Claude used in the first 74 runs. The summary of a run lists what was refused.
 * It prevents accidents, it is no sandbox: a value that only exists when the command runs, such as an
 * option inside a variable, is not followed. An eval runs the code of a ref, so only use refs you trust.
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

const PLAIN = 'cd pwd echo cat head tail grep ls wc diff true done fi }'.split(' ');
const KEYWORDS = ['if', 'elif', 'then', 'else', 'do', '!', '{'];
const NAME = /^(?:[a-z]\w*|[A-Z]|BASE)$/; // Not PATH and the like.
const GIT_READS = 'diff log show status merge-base rev-parse rev-list ls-files ls-tree grep blame cat-file'.split(' ');
const GIT_FORMS = {
  fetch: ['-q', '--quiet', 'origin', 'main'],
  branch: ['-a', '-r', '-v', '-vv', '--all', '--list', '--show-current'],
  remote: ['-v'],
  'symbolic-ref': ['-q', '--short', 'refs/remotes/origin/HEAD'],
};
const none = (args, pattern) => !args.some((arg) => pattern.test(arg));
const OPTION = /(?:^|\s)-/;

/** Commands that can also write or start a program, each with a test for the arguments that do not. */
const CAREFUL = {
  git: ([name, ...args]) => {
    if (name === '--no-pager') return CAREFUL.git(args);
    if (name === '-C') return CAREFUL.git(args.slice(1));
    if (GIT_READS.includes(name)) return none(args, /^-\w*O|^--(?:o[up]|ext|textc)/);
    return Object.hasOwn(GIT_FORMS, name) && args.every((arg) => GIT_FORMS[name].includes(arg));
  },
  sed: ([flag, script, ...files]) => flag === '-n' && /^[\d,$;p ]+$/.test(script) && none(files, OPTION),
  for: ([name, , ...values]) => NAME.test(name) && none(values, OPTION),
  '[': ([test, , end, ...more]) => /^-[defs]$/.test(test) && end === ']' && !more.length,
};

function looks([first, ...rest]) {
  if (first === undefined) return true;
  const [, variable, value] = first.match(/^(\w+)=([^]*)$/) ?? [];
  if (variable) return NAME.test(variable) && !OPTION.test(value) && looks(rest);
  if (KEYWORDS.includes(first)) return looks(rest);
  return PLAIN.includes(first) || (Object.hasOwn(CAREFUL, first) && CAREFUL[first](rest));
}

/**
 * The words of every simple command in it, also of those inside $( ).
 * Throws on what it cannot read: files written, here-documents, functions, backticks, ${x@P}.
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
      if (next(/\$(?:\(\(|\{(?!\w+\}))/y)) fail(); // Can hold commands too.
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
