#!/usr/bin/env node
// Copilot (Agent Plugins) preToolUse guard: deny direct edits to AI_README.md.
//
// Write-tool names differ per client (CLI create/edit, VS Code create_file,
// replace_string_in_file, apply_patch...), so hooks.json sets no matcher and this
// script filters by name. Read tools (view, read_file) also take a path and must
// stay allowed.

'use strict';

const { isAiReadme, denyReason, onPayload } = require('../core.cjs');

const WRITE_TOOL = /create|edit|write|replace|patch|insert/i;
const PATH_KEY = /^(file_?path|filepath|path|notebook_?path)$/i;
// apply_patch carries its paths inside the patch text.
const PATCH_FILE = /^(?:\*\*\* (?:Add|Update|Delete) File: |(?:\+\+\+|---) (?:[ab]\/)?)(.+?)\s*$/gm;

// Collect file paths from tool arguments: path-like keys, plus file headers in
// patch text. Content fields are not scanned, so editing a file that merely
// mentions AI_README.md stays allowed.
function targets(args, depth = 0) {
  const found = [];
  if (typeof args === 'string') {
    for (const m of args.matchAll(PATCH_FILE)) found.push(m[1]);
    return found;
  }
  if (!args || typeof args !== 'object' || depth > 3) return found;
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      if (PATH_KEY.test(key)) found.push(value);
      else if (/patch|input/i.test(key)) found.push(...targets(value, depth + 1));
    } else {
      found.push(...targets(value, depth + 1));
    }
  }
  return found;
}

onPayload((payload) => {
  // camelCase payload (toolName/toolArgs), or the Claude-compatible PascalCase one.
  const tool = payload.toolName || payload.tool_name;
  let args = payload.toolArgs !== undefined ? payload.toolArgs : payload.tool_input;
  if (!tool || !WRITE_TOOL.test(tool)) return;
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch (e) { /* raw patch text */ }
  }
  if (!targets(args).some(isAiReadme)) return;

  // Copilot reads top-level fields, not Claude's hookSpecificOutput wrapper.
  process.stdout.write(JSON.stringify({
    permissionDecision: 'deny',
    permissionDecisionReason: denyReason(tool),
  }));
});
