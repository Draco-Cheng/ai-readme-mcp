#!/usr/bin/env node
// Claude Code PreToolUse guard: deny direct Write/Edit/NotebookEdit on AI_README.md.
//
// Deliberately type:"command", NOT type:"mcp_tool". An mcp_tool hook degrades to a
// silent non-blocking error when the server is not connected, which would turn this
// gate off exactly when the MCP tools are unavailable — the worst possible failure
// mode for a rule whose whole job is to force traffic through those tools.

'use strict';

const { isAiReadme, denyReason, onPayload } = require('../core.cjs');

onPayload((payload) => {
  const input = payload.tool_input;
  if (!input) return;

  // Write/Edit use file_path; NotebookEdit uses notebook_path.
  if (!isAiReadme(input.file_path || input.notebook_path)) return;

  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: denyReason(payload.tool_name),
    },
  }));
});
