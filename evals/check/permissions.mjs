/**
 * Stands in for the person at the keyboard: looking is fine, nothing else. It has to answer, because
 * after one refused command Claude gives up on git and judges without the diff.
 *
 * It knows the commands Claude used in the first 74 runs. The summary of a run lists what was refused.
 * It prevents accidents, it is no sandbox: what a $( ) prints is not looked at. An eval runs the code
 * of a ref, so only use refs you trust.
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
const NAME = '(?:[a-z]\\w*|[A-Z]|BASE)'; // Of a variable. Not PATH and the like.
const ASSIGNED = new RegExp(`^${NAME}=([^]*)$`);
const VARIABLE = new RegExp(`\\$(?:${NAME}(?![\\w{])|\\{${NAME}\\}|\\?)`, 'y');
/** {a,b} with plain names only, none of them empty or an option. */
const BRACES = /\{(?!\w+\.\.)[\w*/.][\w*/.-]*(?:,[\w*/.][\w*/.-]*)*\}/y;
/** Stands in a word for what is only known when the command runs: a variable or a $( ). */
const VALUE = '\0';
/** Also what turns into an option when the value before it is empty or ends in a space. */
const OPTION = /(?:^|[\s\0])-/;
const GIT_READS = 'diff log show status merge-base rev-parse rev-list ls-files ls-tree grep blame cat-file'.split(' ');
const GIT_FORMS = {
  fetch: ['-q', '--quiet', 'origin', 'main'],
  branch: ['-a', '-r', '-v', '-vv', '--all', '--list', '--show-current'],
  remote: ['-v'],
  'symbolic-ref': ['-q', '--short', 'refs/remotes/origin/HEAD'],
};
const none = (args, pattern) => !args.some((arg) => pattern.test(arg));

/** Commands that can also write or start a program, each with a test for the arguments that do not. */
const CAREFUL = {
  git: ([name, ...args]) => {
    if (name === '--no-pager') return CAREFUL.git(args);
    if (name === '-C') return /^[\w./-]+$/.test(args[0]) && CAREFUL.git(args.slice(1));
    // An option has to be written out.
    if (GIT_READS.includes(name)) return none(args, /^-\w*O|^--(?:o[up]|ext|textc)|^-[^]*[\0{]|\0-/);
    return Object.hasOwn(GIT_FORMS, name) && args.every((arg) => GIT_FORMS[name].includes(arg));
  },
  sed: ([flag, script, ...files]) => flag === '-n' && /^[\d,$;p ]+$/.test(script) && none(files, OPTION),
  for: ([name, word, ...values]) => ASSIGNED.test(`${name}=`) && word === 'in' && none(values, OPTION),
  '[': ([test, , end, ...more]) => /^-[defs]$/.test(test) && end === ']' && !more.length,
};

function looks([first, ...rest]) {
  if (first === undefined) return true;
  const value = first.match(ASSIGNED)?.[1];
  if (value !== undefined) return !OPTION.test(value) && looks(rest);
  if (KEYWORDS.includes(first)) return looks(rest);
  return PLAIN.includes(first) || (Object.hasOwn(CAREFUL, first) && CAREFUL[first](rest));
}

/**
 * The words of every simple command in it, also of those inside $( ).
 * Throws on what it cannot read: files written, here-documents, functions, backticks, ${x@P}, $[x].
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
  /** Two brackets in a row would be arithmetic, which can hold commands too. */
  const readBrackets = () => (next(/\((?!(?:\s|\\\n)*\()/y) ? read(true) : fail());

  /** Reads up to the closing bracket, or to the end. */
  function read(inBrackets) {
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
      if (at >= bash.length) return inBrackets || quoted ? fail() : endCommand();
      if (next(/\$(?=\()/y)) {
        readBrackets();
        add(VALUE);
      } else if (next(VARIABLE)) add(VALUE);
      else if (next(/\$(?=[\w{[*@#!$-])/y)) fail();
      else if (quoted) {
        if (next(/"/y)) quoted = false;
        else add(next(/\\[$"`\\]/y)?.[1] ?? next(/\\(?!\n)|[^`\\]/y) ?? fail());
      } else if (next(/"/y)) {
        add('');
        quoted = true;
      } else if (next(/[ \t]+/y)) endWord();
      else if (next(/[;&|\n]/y)) endCommand();
      else if (inBrackets && next(/\)/y)) return endCommand();
      // Between words only: a comment, a continued line, output thrown away.
      else if (word === undefined && next(/#[^\n]*|\\\n|\d?>(?:&[12]|[ \t]*\/dev\/null)(?=[\s;&|)]|$)/y)) continue;
      else if (word === undefined && words.every((w) => KEYWORDS.includes(w)) && bash[at] === '(') readBrackets();
      else add(next(/'[^']*'/y)?.slice(1, -1) ?? next(/\\[^\n]/y)?.[1] ?? next(BRACES) ?? next(/\{(?=\s)|[^\s'"`$<>(){\\]/y) ?? fail());
    }
  }

  read();
  return commands;
}

function fail() {
  throw new Error('Cannot read this');
}
