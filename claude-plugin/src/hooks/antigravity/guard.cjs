#!/usr/bin/env node
// Antigravity PreToolUse guard: deny direct write_file/edit_file on AI_README.md.
//
// To allow, print nothing. On Antigravity 2.38.0 an empty object ({}) and a non-zero
// exit both DENY the call, whatever the docs say. An explicit "allow" is avoided too:
// it could skip the user's own permission prompt.

'use strict';

const { isAiReadme, denyReason, onPayload } = require('../core.cjs');

onPayload((payload) => {
  const call = payload.toolCall;
  if (!call || !call.args || !isAiReadme(call.args.Path)) return;

  process.stdout.write(JSON.stringify({
    decision: 'deny',
    reason: denyReason(call.name),
  }));
});
