/**
 * Stands in for the person at the keyboard: looking is fine, nothing else. It has to answer, because
 * after one refused command Claude gives up on git and judges without the diff.
 *
 * It knows the commands Claude used in the first 74 runs. The summary of a run lists what was refused.
 * Every option has to be listed below: many commands that only read have one that writes or starts a program.
 * It is no sandbox. It does not limit which files Claude reads, and an eval runs the code of a ref, so only
 * use refs you trust.
 */
const TOOLS = /^(Read|Glob|Grep|Skill)$|__(get|validate|discover)_/;

/**
 * A hook, not can_use_tool: that one is only asked about what nothing else allows, and the skill's own
 * allowed-tools let through any "git diff", also one with --output.
 */
export async function beforeTool({ tool_name: tool, tool_input: input }) {
  const allow = TOOLS.test(tool) || (tool === 'Bash' && onlyLooks(input?.command));
  return {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: allow ? 'allow' : 'deny',
      permissionDecisionReason: allow ? 'Only looks' : 'Not available here. Use git and the file tools, and change nothing.',
    },
  };
}

/** For git in a run: none of your own settings, which can name programs to start, and no network. */
export const gitEnv = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_ALLOW_PROTOCOL: 'file',
  GIT_TERMINAL_PROMPT: '0',
};

export function onlyLooks(bash) {
  try {
    return commandsIn(bash).every(looks);
  } catch {
    return false;
  }
}

const HARMLESS = 'echo true done fi }'.split(' '); // Whatever the arguments.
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

/** Tests arguments: every option must be listed and written in full, so --outp is not taken for something else. */
const options = (letters, ...names) => {
  const known = new RegExp(`^-(?:[${letters}]+[\\d,]*|\\d+|-(?:${names.join('|')})(?:=[^\0]*)?|-)$`);
  return (args) => args.every((arg) => !OPTION.test(arg) || known.test(arg));
};
const only = (...words) => (args) => args.every((arg) => words.includes(arg));

const DIFF = ['stat', 'numstat', 'shortstat', 'name-only', 'name-status', 'cached', 'staged', 'merge-base', 'unified'];
const LOOK = [...DIFF, 'find-renames', 'no-renames', 'no-color', 'no-ext-diff', 'no-textconv', 'word-diff', 'diff-filter'];
const LOG = [...LOOK, 'oneline', 'format', 'pretty', 'max-count', 'all', 'graph', 'decorate', 'no-patch', 'reverse', 'follow', 'merges', 'no-merges'];
const SEARCH = ['include', 'exclude', 'exclude-dir', 'color', 'line-number', 'files-with-matches', 'ignore-case', 'count'];

const GIT = {
  diff: options('pURMCwbzs', ...LOOK),
  log: options('pURMCwbznsSG', ...LOG),
  show: options('pURMCwbznsSG', ...LOG),
  status: options('sbuz', 'short', 'branch', 'porcelain', 'untracked-files'),
  'merge-base': options('a', 'all', 'fork-point', 'is-ancestor'),
  'rev-parse': options('q', 'abbrev-ref', 'short', 'verify', 'quiet', 'show-toplevel', 'show-prefix', 'symbolic-full-name'),
  'rev-list': options('n', 'count', 'max-count', 'left-right', 'all'),
  'ls-files': options('comsz', 'others', 'cached', 'modified', 'exclude-standard', 'full-name'),
  'ls-tree': options('rtlz', 'name-only', 'full-tree'),
  grep: options('ABCEFGHILPWchilnopqvwe', 'untracked', 'cached', 'and', 'or', 'not', 'heading', 'break', ...SEARCH),
  blame: options('Lwselp'),
  'cat-file': options('ptse'),
  // The check starts with it. The origin of a case is a folder next to it.
  fetch: only('-q', '--quiet', 'origin', 'main'),
  branch: only('-a', '-r', '-v', '-vv', '--all', '--list', '--show-current'),
  remote: only('-v'),
  'symbolic-ref': only('-q', '--short', 'refs/remotes/origin/HEAD'),
};

const COMMANDS = {
  git: ([name, ...args]) => {
    if (name === '--no-pager') return COMMANDS.git(args);
    if (name === '-C') return /^[\w./][\w./-]*$/.test(args[0]) && COMMANDS.git(args.slice(1));
    return Object.hasOwn(GIT, name) && GIT[name](args);
  },
  cd: options('P'),
  pwd: options('P'),
  cat: options('nAbsevT'),
  head: options('ncq'),
  tail: options('ncq'),
  wc: options('lwcm'),
  ls: options('1aAlRdhtrSF'),
  diff: options('uUrqNwbBiy', 'brief', 'unified'),
  grep: options('ABCEFGHILPRcehilmnoqrsvwxz', ...SEARCH),
  sed: ([flag, script, ...files]) => flag === '-n' && /^\d+(?:,(?:\d+|\$))?p(?:; *\d+(?:,(?:\d+|\$))?p)*$/.test(script) && !files.some((file) => OPTION.test(file)),
  for: ([name, word, ...values]) => ASSIGNED.test(`${name}=`) && word === 'in' && !values.some((value) => OPTION.test(value)),
  '[': ([test, , end, ...more]) => /^-[defs]$/.test(test) && end === ']' && !more.length,
};

/**
 * What a $( ) prints becomes arguments, so it may only print commits, paths and file names.
 * rev-parse repeats what it does not know, hence no blanks in an argument.
 */
function printsNames([first, ...rest]) {
  if (first === undefined) return true;
  if (first === 'grep') return rest.length === 2 && /^-[Eiv]+$/.test(rest[0]); // Filters, opens no file.
  return first === 'git' && ['merge-base', 'rev-parse', 'ls-files'].includes(rest[0]) && !rest.some((word) => /\s/.test(word));
}

function looks([first, ...rest]) {
  if (first === undefined) return true;
  const value = first.match(ASSIGNED)?.[1];
  if (value !== undefined) return !OPTION.test(value) && looks(rest);
  if (KEYWORDS.includes(first)) return looks(rest);
  return HARMLESS.includes(first) || (Object.hasOwn(COMMANDS, first) && COMMANDS[first](rest));
}

/**
 * The words of every simple command in it, also of those inside $( ).
 * Throws on what it cannot read: files written, here-documents, functions, backticks, ${x@P}, $[x].
 */
function commandsIn(bash) {
  if (bash.includes('\r')) fail(); // Git Bash drops it, which can join what stands around it.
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
        const before = commands.length;
        readBrackets();
        if (!commands.slice(before).every(printsNames)) fail();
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
