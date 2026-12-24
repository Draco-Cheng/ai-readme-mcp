#!/usr/bin/env node
// Behavior tests for the SessionStart hook's once-per-project nudge.

'use strict';

const { execFileSync, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOOK = path.join(__dirname, '..', 'src', 'hooks', 'claude', 'session.cjs');
const COPILOT_HOOK = path.join(__dirname, '..', 'src', 'hooks', 'copilot', 'session.cjs');
const PLUGIN_ROOT = path.join(__dirname, '..');
const NUDGE = 'No AI_README.md at project root';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-readme-session-'));
const dataDir = path.join(tmp, 'plugin-data');
const project = path.join(tmp, 'project');
fs.mkdirSync(project);

function run(cwd) {
  return execFileSync('node', [HOOK], {
    cwd,
    env: { ...process.env, CLAUDE_PLUGIN_DATA: dataDir },
  }).toString();
}

let failed = 0;
function check(name, ok) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  if (!ok) failed++;
}

try {
  const first = run(project);
  check('rules always injected', first.includes('AI_README CONVENTIONS ACTIVE'));
  check('init runs automatically and is announced',
    first.includes('call init_ai_readme(projectRoot), then') &&
    first.includes('tell the user which AI_README files you created'));
  check('first session nudges', first.includes(NUDGE));
  check('suggests learn, never runs it', first.includes('run the learn skill') && first.includes('Never run it yourself'));
  check('second session stays quiet', !run(project).includes(NUDGE));
  check('nothing written to the project', fs.readdirSync(project).length === 0);
  check('marker written to plugin data dir', fs.readdirSync(path.join(dataDir, 'nudge-shown')).length === 1);

  const other = path.join(tmp, 'other');
  fs.mkdirSync(other);
  check('other project still nudged', run(other).includes(NUDGE));

  const withReadme = path.join(tmp, 'with-readme');
  fs.mkdirSync(withReadme);
  fs.writeFileSync(path.join(withReadme, 'AI_README.md'), '# AI_README\n');
  check('project with AI_README not nudged', !run(withReadme).includes(NUDGE));

  // Copilot: JSON { additionalContext } on stdout, project dir from the payload's cwd.
  const copilotProject = path.join(tmp, 'copilot');
  fs.mkdirSync(copilotProject);
  const out = execFileSync('node', [COPILOT_HOOK], {
    cwd: tmp,
    input: JSON.stringify({ sessionId: 's', timestamp: 0, cwd: copilotProject, source: 'startup' }),
    env: { ...process.env, CLAUDE_PLUGIN_DATA: dataDir },
  }).toString();
  let ctx = '';
  try { ctx = JSON.parse(out).additionalContext || ''; } catch (e) { /* stays empty */ }
  check('copilot gets JSON additionalContext', ctx.includes('AI_README CONVENTIONS ACTIVE'));
  check('copilot uses payload cwd', ctx.includes(NUDGE));
  check('copilot without payload still JSON', (() => {
    try {
      return JSON.parse(execFileSync('node', [COPILOT_HOOK], { cwd: withReadme, input: '', env: { ...process.env, CLAUDE_PLUGIN_DATA: dataDir } }).toString()).additionalContext.length > 0;
    } catch (e) { return false; }
  })());

  // Antigravity: run the command from hooks.json the way the client does, from the
  // plugin folder. The project dir must come from the payload.
  const command = JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'hooks.json'), 'utf8'))['ai-readme'].SessionStart[0].command;
  const antigravity = (payload) => {
    const env = { ...process.env, PLUGIN_DATA: path.join(tmp, 'antigravity-data') };
    delete env.CLAUDE_PLUGIN_DATA;
    const stdout = execSync(command, { cwd: PLUGIN_ROOT, input: JSON.stringify(payload), env }).toString();
    return JSON.parse(stdout).injectSteps[0].systemMessage.systemMessage;
  };
  const antigravityProject = path.join(tmp, 'antigravity');
  fs.mkdirSync(antigravityProject);
  const injected = antigravity({ cwd: antigravityProject, workspacePaths: [antigravityProject] });
  check('antigravity gets injectSteps rules', injected.includes('AI_README CONVENTIONS ACTIVE'));
  check('antigravity uses payload cwd', injected.includes(NUDGE));
  check('antigravity marker in PLUGIN_DATA', fs.existsSync(path.join(tmp, 'antigravity-data', 'nudge-shown')));
  check('antigravity falls back to workspacePaths', !antigravity({ workspacePaths: [withReadme] }).includes(NUDGE));
  check('antigravity without project: rules, no nudge', (() => {
    const text = antigravity({});
    return text.includes('AI_README CONVENTIONS ACTIVE') && !text.includes(NUDGE);
  })());
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

if (failed) {
  console.log(`\n${failed} failed`);
  process.exit(1);
}
console.log('\nall passed');
