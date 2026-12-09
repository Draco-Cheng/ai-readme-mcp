#!/usr/bin/env node
// PreToolUse guard — deny direct edits to AI_README.md files.
//
// Deliberately type:"command", NOT type:"mcp_tool". An mcp_tool hook degrades to a
// silent non-blocking error when the server is not connected, which would turn this
// gate off exactly when the MCP tools are unavailable — the worst possible failure
// mode for a rule whose whole job is to force traffic through those tools.

'use strict';

// Match the basename, so the guard covers AI_README.md at any depth on either
// platform. Splitting on both separators beats a regex character class here: a
// literal backslash inside a class needs four backslashes in a string literal,
// which is exactly the kind of escaping that silently decays into "[\/]" — a
// class holding only a forward slash, which stops guarding Windows paths.
const TARGET = /^AI_README\.md$/i;

function basename(p) {
  const parts = p.split(/[/\\]/);
  return parts[parts.length - 1];
}

// A hook that throws blocks nothing but still surfaces noise, so every failure path
// below falls through to a clean allow.
function allow() {
  process.stdout.write('');
  process.exit(0);
}

// Copilot (Agent Plugins) runs this script with --copilot. Its hooks read top-level
// JSON, not Claude's hookSpecificOutput wrapper.
const COPILOT = process.argv.includes('--copilot');

function deny(reason) {
  const decision = { permissionDecision: 'deny', permissionDecisionReason: reason };
  process.stdout.write(JSON.stringify(COPILOT
    ? decision
    : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } }));
  process.exit(0);
}

// Claude: Write/Edit use file_path; NotebookEdit uses notebook_path.
function claudeTargets(input) {
  return [input.file_path, input.notebook_path];
}

// Copilot's write tools differ per client (CLI create/edit, VS Code create_file,
// replace_string_in_file, apply_patch...), so the Copilot hook has no matcher and
// filters here. Read tools (view, read_file) also take a path and must stay allowed.
const COPILOT_WRITE_TOOL = /create|edit|write|replace|patch|insert/i;
const PATH_KEY = /^(file_?path|filepath|path|notebook_?path)$/i;
// apply_patch carries its paths inside the patch text.
const PATCH_FILE = /^(?:\*\*\* (?:Add|Update|Delete) File: |(?:\+\+\+|---) (?:[ab]\/)?)(.+?)\s*$/gm;

function copilotTargets(args, depth = 0) {
  const found = [];
  if (typeof args === 'string') {
    for (const m of args.matchAll(PATCH_FILE)) found.push(m[1]);
    return found;
  }
  if (!args || typeof args !== 'object' || depth > 3) return found;
  for (const [key, value] of Object.entries(args)) {
    if (typeof value === 'string') {
      if (PATH_KEY.test(key)) found.push(value);
      else if (/patch|input/i.test(key)) found.push(...copilotTargets(value, depth + 1));
    } else {
      found.push(...copilotTargets(value, depth + 1));
    }
  }
  return found;
}

let raw = '';
process.stdin.on('data', (c) => { raw += c; });
process.stdin.on('end', () => {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch (e) {
    return allow();
  }
  if (!payload) return allow();

  let tool;
  let targets;
  if (payload.tool_input) {
    // Claude, and Copilot's Claude-compatible (PascalCase) payload.
    tool = payload.tool_name;
    targets = COPILOT ? copilotTargets(payload.tool_input) : claudeTargets(payload.tool_input);
  } else if (COPILOT && payload.toolName) {
    tool = payload.toolName;
    let args = payload.toolArgs;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch (e) { /* raw patch text */ }
    }
    targets = copilotTargets(args);
  } else {
    return allow();
  }

  if (COPILOT && !COPILOT_WRITE_TOOL.test(String(tool))) return allow();
  const hit = targets.some((t) => typeof t === 'string' && TARGET.test(basename(t)));
  if (!hit) return allow();

  deny(
    'AI_README.md is managed by the ai-readme-manager MCP server. Direct ' +
    (tool || 'file') + ' edits bypass validation, conflict detection, ' +
    'token-budget checks and quality scoring.\n\n' +
    'Use update_ai_readme instead:\n' +
    '  update_ai_readme(projectRoot, path, operations)\n\n' +
    'Operations: append | prepend | replace | insert_after_section | ' +
    'insert_before_section | replace_all.\n' +
    'To reduce an over-budget file, call compress_ai_readme first.'
  );
});
