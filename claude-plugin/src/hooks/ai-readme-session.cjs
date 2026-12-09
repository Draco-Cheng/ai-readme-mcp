#!/usr/bin/env node
// SessionStart hook — inject the AI_README operating rules as standing context.
//
// A plugin cannot ship a CLAUDE.md (plugin-root CLAUDE.md is never loaded as project
// context). SessionStart stdout is injected instead, which is what makes these rules
// always-on without the user pasting anything into their own CLAUDE.md.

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
  'Never edit AI_README.md with Write/Edit. A PreToolUse hook denies those calls. Use',
  'update_ai_readme, which applies validation, conflict detection and quality scoring.',
];

let output = RULES.join('\n');

// Copilot (Agent Plugins) runs this script with --copilot. It ignores plain-text
// stdout and reads { additionalContext } instead; its payload carries the cwd.
const COPILOT = process.argv.includes('--copilot');

function projectDir() {
  if (COPILOT) {
    try {
      const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
      if (payload && typeof payload.cwd === 'string' && payload.cwd) return payload.cwd;
    } catch (e) {
      // No or bad payload: fall back to the process cwd.
    }
  }
  return process.cwd();
}

// Discovery nudge, shown at most once per project. A repo with no AI_README needs one
// prompt to get started; repeating it every session would be pure noise (and pure tokens).
// The marker lives in the plugin's data dir, keyed by project path, never in the user's
// repo: writing there would leave an untracked .claude/ folder in every project opened.
function markerPath(cwd) {
  const dataDir = process.env.CLAUDE_PLUGIN_DATA || process.env.PLUGIN_DATA ||
    process.env.COPILOT_PLUGIN_DATA ||
    path.join(os.homedir(), '.claude', 'plugins', 'data', 'ai-readme');
  // Windows paths are case-insensitive: D:/Proj and d:/proj are the same project.
  const key = process.platform === 'win32' ? cwd.toLowerCase() : cwd;
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
  return path.join(dataDir, 'nudge-shown', hash);
}

try {
  const cwd = path.resolve(projectDir());
  const marker = markerPath(cwd);

  if (!fs.existsSync(marker) && !fs.existsSync(path.join(cwd, 'AI_README.md'))) {
    try {
      fs.mkdirSync(path.dirname(marker), { recursive: true });
      fs.writeFileSync(marker, cwd);
    } catch (e) {
      // Unwritable data dir: still worth nudging, just not worth remembering.
    }
    output += '\n\nNo AI_README.md at project root yet. On the first code-related task, ' +
      'run init_ai_readme(projectRoot) as above so conventions persist across sessions.';
  }
} catch (e) {
  // Never block session start over a nudge.
}

process.stdout.write(COPILOT ? JSON.stringify({ additionalContext: output }) : output);
