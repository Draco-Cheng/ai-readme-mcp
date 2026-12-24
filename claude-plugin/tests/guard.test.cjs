#!/usr/bin/env node
// Behavior tests for the PreToolUse guard.
//
// Windows paths must be written with String.raw: a plain 'D:\p\AI_README.md'
// literal silently drops the backslashes, which produced a passing-looking test
// against a path the guard never actually receives.

'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const R = String.raw;

const HOOKS = path.join(__dirname, '..', 'src', 'hooks');
const HOOK = path.join(HOOKS, 'claude', 'guard.cjs');
const COPILOT_HOOK = path.join(HOOKS, 'copilot', 'guard.cjs');
const ANTIGRAVITY_HOOK = path.join(HOOKS, 'antigravity', 'guard.cjs');

function run(input, hook = HOOK) {
  return execFileSync('node', [hook], { input }).toString();
}

function verdict(tool, filePath) {
  const key = tool === 'NotebookEdit' ? 'notebook_path' : 'file_path';
  const out = run(JSON.stringify({ tool_name: tool, tool_input: { [key]: filePath } }));
  return out.includes('"deny"') ? 'DENY' : 'ALLOW';
}

const cases = [
  ['win backslash', 'Edit', R`D:\proj\AI_README.md`, 'DENY'],
  ['win nested', 'Write', R`D:\a\src\AI_README.md`, 'DENY'],
  ['win lowercase', 'Edit', R`D:\p\ai_readme.md`, 'DENY'],
  ['posix', 'Edit', '/home/p/AI_README.md', 'DENY'],
  ['bare name', 'Write', 'AI_README.md', 'DENY'],
  ['notebook_path', 'NotebookEdit', 'nb/AI_README.md', 'DENY'],
  ['win normal ts', 'Edit', R`D:\proj\src\index.ts`, 'ALLOW'],
  ['decoy prefix', 'Edit', R`D:\docs\MY_AI_README.md`, 'ALLOW'],
  ['plain README', 'Edit', 'README.md', 'ALLOW'],
  ['suffix decoy', 'Edit', 'AI_README.md.bak', 'ALLOW'],
];

let failed = 0;

// The denial tells the model not to retry through a shell.
{
  const out = run(JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'AI_README.md' } }));
  const ok = out.includes('Do not work around this with shell commands.');
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  deny names shell  ' + (ok ? 'yes' : 'no'));
}

// The denial tells the model how to call update_ai_readme, so its names must match the
// tool's schema: a wrong one costs a failed call every time.
{
  const out = run(JSON.stringify({ tool_name: 'Edit', tool_input: { file_path: 'AI_README.md' } }));
  const schema = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'tools', 'update.ts'), 'utf8');
  const types = schema.match(/type: z\s*\.enum\(\[([^\]]+)\]/)[1].match(/[a-z-]+/g).sort().join();
  const named = JSON.parse(out).hookSpecificOutput.permissionDecisionReason
    .match(/Operations: (.+)\./)[1].split(' | ').sort().join();
  const ok = named === types && out.includes('readmePath') && /readmePath: z/.test(schema);
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  deny matches tool schema  ' + (ok ? 'yes' : named + ' vs ' + types));
}

for (const [label, tool, filePath, want] of cases) {
  const got = verdict(tool, filePath);
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  ' + label.padEnd(16) + got);
}

// Malformed input must fall through to allow. A guard that throws blocks nothing
// but still floods the session with hook errors.
for (const [label, input] of [
  ['malformed', 'not json'],
  ['empty', ''],
  ['no tool_input', '{"tool_name":"Edit"}'],
]) {
  let ok;
  try {
    ok = !run(input).includes('"deny"');
  } catch (e) {
    ok = false;
  }
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  ' + label.padEnd(16) + 'ALLOW (no crash)');
}

// Copilot adapter: camelCase payload with toolArgs, per-client tool names,
// top-level output. The Claude-compatible PascalCase payload must work too.
const copilotCases = [
  ['cli edit', { toolName: 'edit', toolArgs: { path: R`D:\p\AI_README.md` } }, 'DENY'],
  ['cli create str', { toolName: 'create', toolArgs: JSON.stringify({ path: '/p/AI_README.md' }) }, 'DENY'],
  ['vscode create', { toolName: 'create_file', toolArgs: { filePath: '/p/src/AI_README.md' } }, 'DENY'],
  ['multi replace', { toolName: 'multi_replace_string_in_file', toolArgs: { replacements: [{ filePath: 'a.ts' }, { filePath: 'AI_README.md' }] } }, 'DENY'],
  ['apply_patch', { toolName: 'apply_patch', toolArgs: { input: '*** Begin Patch\n*** Update File: /p/AI_README.md\n@@\n-a\n+b\n*** End Patch' } }, 'DENY'],
  ['patch string', { toolName: 'apply_patch', toolArgs: '--- a/AI_README.md\n+++ b/AI_README.md\n' }, 'DENY'],
  ['pascal payload', { tool_name: 'Edit', tool_input: { file_path: '/p/AI_README.md' } }, 'DENY'],
  ['view allowed', { toolName: 'view', toolArgs: { path: '/p/AI_README.md' } }, 'ALLOW'],
  ['read_file ok', { toolName: 'read_file', toolArgs: { filePath: '/p/AI_README.md' } }, 'ALLOW'],
  ['other file', { toolName: 'edit', toolArgs: { path: '/p/README.md' } }, 'ALLOW'],
  ['content mention', { toolName: 'edit', toolArgs: { path: '/p/README.md', new_str: '--- a/AI_README.md' } }, 'ALLOW'],
  ['other patch', { toolName: 'apply_patch', toolArgs: { input: '*** Update File: src/a.ts\n' } }, 'ALLOW'],
  ['bash ignored', { toolName: 'bash', toolArgs: { command: 'echo > AI_README.md' } }, 'ALLOW'],
  // Real Copilot CLI payload (captured from a live session): a toolCalls batch.
  ['batch patch', { sessionId: 's', cwd: 'C:/p', toolCalls: [{ id: 'c1', name: 'apply_patch', args: '*** Begin Patch\n*** Update File: AI_README.md\n+test\n*** End Patch\n' }] }, 'DENY'],
  ['batch edit', { sessionId: 's', cwd: 'C:/p', toolCalls: [{ id: 'c1', name: 'view', args: { path: 'AI_README.md' } }, { id: 'c2', name: 'edit', args: { path: R`C:\p\AI_README.md` } }] }, 'DENY'],
  ['batch other', { sessionId: 's', cwd: 'C:/p', toolCalls: [{ id: 'c1', name: 'apply_patch', args: '*** Begin Patch\n*** Add File: notes.md\n+hi\n*** End Patch\n' }] }, 'ALLOW'],
  ['batch mcp', { sessionId: 's', cwd: 'C:/p', toolCalls: [{ id: 'c1', name: 'ai-readme-manager-update_ai_readme', args: { readmePath: 'AI_README.md' } }] }, 'ALLOW'],
  ['batch empty', { sessionId: 's', cwd: 'C:/p', toolCalls: [] }, 'ALLOW'],
  ['own mcp tool', { sessionId: 's', cwd: 'C:/p', toolCalls: [{ id: 'c1', name: 'ai-readme-manager-create_ai_readme', args: { path: 'AI_README.md' } }] }, 'ALLOW'],
];

for (const [label, payload, want] of copilotCases) {
  const out = run(JSON.stringify(payload), COPILOT_HOOK);
  let got = 'ALLOW';
  if (out) {
    const parsed = JSON.parse(out);
    // Copilot reads top-level fields, not Claude's wrapper.
    if (parsed.permissionDecision === 'deny' && parsed.permissionDecisionReason && !parsed.hookSpecificOutput) got = 'DENY';
    else got = 'BAD-SHAPE';
  }
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  copilot ' + label.padEnd(16) + got);
}

for (const [label, input] of [['malformed', 'not json'], ['empty', ''], ['null', 'null']]) {
  let ok;
  try {
    ok = run(input, COPILOT_HOOK) === '';
  } catch (e) {
    ok = false; // a crashed preToolUse hook denies on Copilot
  }
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  copilot ' + label.padEnd(16) + 'ALLOW (no crash)');
}

// Antigravity adapter: payload shape captured from a live 2.38.0 session. Allow must
// be NO output: Antigravity reads {} and a crash as deny, blocking every file write.
const antigravityCases = [
  ['write_file', { toolCall: { id: 'c1', name: 'write_file', args: { Path: R`c:\p\AI_README.md`, Content: 'x' } } }, 'DENY'],
  ['edit_file', { toolCall: { id: 'c1', name: 'edit_file', args: { Path: '/p/src/AI_README.md', Target: 'a', Replacement: 'b' } } }, 'DENY'],
  ['other file', { toolCall: { id: 'c1', name: 'write_file', args: { Path: R`c:\p\ok.md`, Content: 'AI_README.md' } } }, 'ALLOW'],
  ['no args', { toolCall: { id: 'c1', name: 'write_file' } }, 'ALLOW'],
  ['no toolCall', { cwd: '/p' }, 'ALLOW'],
  ['malformed', 'not json', 'ALLOW'],
  ['empty', '', 'ALLOW'],
  ['null', 'null', 'ALLOW'],
];

for (const [label, payload, want] of antigravityCases) {
  let got;
  try {
    const out = run(typeof payload === 'string' ? payload : JSON.stringify(payload), ANTIGRAVITY_HOOK);
    if (out === '') got = 'ALLOW';
    else {
      const parsed = JSON.parse(out);
      got = parsed.decision === 'deny' && parsed.reason ? 'DENY' : 'BAD-SHAPE';
    }
  } catch (e) {
    got = 'CRASH';
  }
  const ok = got === want;
  if (!ok) failed++;
  console.log((ok ? 'ok  ' : 'FAIL') + '  antigravity ' + label.padEnd(16) + got);
}

const total = cases.length + 3 + copilotCases.length + 3 + antigravityCases.length + 2;
console.log('\n' + (total - failed) + '/' + total + ' passed');
if (failed) process.exit(1);
