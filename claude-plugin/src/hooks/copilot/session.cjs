#!/usr/bin/env node
// Copilot (Agent Plugins) sessionStart hook: inject the AI_README operating rules.
//
// Copilot ignores plain-text stdout and reads { additionalContext } only. The
// project dir comes from the payload's cwd, falling back to the process cwd.

'use strict';

const fs = require('fs');
const { sessionContext } = require('../core.cjs');

let projectDir = process.cwd();
try {
  const payload = JSON.parse(fs.readFileSync(0, 'utf8'));
  if (payload && typeof payload.cwd === 'string' && payload.cwd) projectDir = payload.cwd;
} catch (e) {
  // No or bad payload: keep the process cwd.
}

process.stdout.write(JSON.stringify({ additionalContext: sessionContext(projectDir) }));
