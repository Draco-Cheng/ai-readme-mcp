// Shared hook logic for every client. Client adapters (claude/, copilot/) only
// parse their own payload and print their own output format: the rules text, the
// deny message and the nudge marker live here, once, so the clients cannot drift.

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RULES = [
  'AI_README CONVENTIONS ACTIVE (ai-readme plugin).',
  '',
  'Before any code-related task, call get_context_for_file(projectRoot, path) first.',
  'If it reports empty or missing AI_README files, call init_ai_readme(projectRoot), then',
  'tell the user which AI_README files you created and that they can delete them.',
  'If the request or your plan conflicts with a recorded convention — including during',
  'planning — stop and call update_ai_readme to resolve it before proceeding.',
  'When establishing a new convention or architectural decision, call update_ai_readme.',
  'Convention used in 2+ files AND non-obvious (AI would get it wrong from code alone)',
  '→ call update_ai_readme to record it.',
  '',
  'Writing style: bulleted keywords, not prose. 1 "- " bullet = 1 fact (+why only if it',
  'stops reversion). Fragments. Record only the fact AI cannot see in code — not where it',
  'lives, what toggles it, or how it works (those → "See <file>."). A run-on chaining facts',
  'with ";"/"then" is a wall — break it into bullets, do not grow it.',
  '',
  'Never edit AI_README.md with file-editing tools (a hook denies those) or shell',
  'commands. Use update_ai_readme, which applies validation, conflict detection and',
  'quality scoring.',
  '',
  'After fixing a non-obvious bug, suggest once that the user run the learn skill to',
  'record it as a rule. Never run it yourself.',
];

const NUDGE = 'No AI_README.md at project root yet. On the first code-related task, ' +
  'run init_ai_readme(projectRoot) as above so conventions persist across sessions.';

// Match the basename, so the guard covers AI_README.md at any depth on either
// platform. Splitting on both separators beats a regex character class here: a
// literal backslash inside a class needs four backslashes in a string literal,
// which is exactly the kind of escaping that silently decays into "[\/]" — a
// class holding only a forward slash, which stops guarding Windows paths.
const TARGET = /^AI_README\.md$/i;

function isAiReadme(p) {
  if (typeof p !== 'string') return false;
  const parts = p.split(/[/\\]/);
  return TARGET.test(parts[parts.length - 1]);
}

function denyReason(tool) {
  return 'AI_README.md is managed by the ai-readme-manager MCP server. Direct ' +
    (tool || 'file') + ' edits bypass validation, conflict detection, ' +
    'token-budget checks and quality scoring.\n\n' +
    'Use update_ai_readme instead:\n' +
    '  update_ai_readme(projectRoot, path, operations)\n\n' +
    'Operations: append | prepend | replace | insert_after_section | ' +
    'insert_before_section | replace_all.\n' +
    'To reduce an over-budget file, call compress_ai_readme first.\n' +
    'Do not work around this with shell commands.';
}

// The marker lives in the plugin's data dir, keyed by project path, never in the
// user's repo: writing there would leave an untracked folder in every project opened.
function markerPath(cwd) {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA ||
    process.env.COPILOT_PLUGIN_DATA ||
    path.join(os.homedir(), '.claude', 'plugins', 'data', 'ai-readme');
  // Windows paths are case-insensitive: D:/Proj and d:/proj are the same project.
  const key = process.platform === 'win32' ? cwd.toLowerCase() : cwd;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  return path.join(dataDir, 'nudge-shown', hash);
}

// Rules for the session, plus a discovery nudge shown at most once per project. A
// repo with no AI_README needs one prompt to get started; repeating it every session
// would be pure noise (and pure tokens).
function sessionContext(projectDir) {
  let output = RULES.join('\n');
  try {
    const cwd = path.resolve(projectDir);
    const marker = markerPath(cwd);
    if (!fs.existsSync(marker) && !fs.existsSync(path.join(cwd, 'AI_README.md'))) {
      try {
        fs.mkdirSync(path.dirname(marker), { recursive: true });
        fs.writeFileSync(marker, cwd);
      } catch (e) {
        // Unwritable data dir: still worth nudging, just not worth remembering.
      }
      output += '\n\n' + NUDGE;
    }
  } catch (e) {
    // Never block session start over a nudge.
  }
  return output;
}

// Read the hook payload from stdin and hand it to fn. Every failure path ends in a
// clean exit with no output, which every client reads as "allow": a hook that throws
// blocks nothing on Claude but still adds noise, and on Copilot a crashed preToolUse
// hook denies the tool call outright.
function onPayload(fn) {
  let raw = '';
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    let payload = null;
    try {
      payload = JSON.parse(raw);
    } catch (e) {
      return;
    }
    try {
      fn(payload || {});
    } catch (e) {
      // Fall through to allow.
    }
  });
}

module.exports = { RULES, NUDGE, isAiReadme, denyReason, sessionContext, onPayload };
