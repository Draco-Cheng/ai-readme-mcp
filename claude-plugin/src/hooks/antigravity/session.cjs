#!/usr/bin/env node
// Antigravity SessionStart hook: inject the AI_README operating rules.
//
// Antigravity runs hooks from the plugin folder, so process.cwd() is never the
// project. The project dir comes from the payload only.

'use strict';

const { RULES, sessionContext, onPayload } = require('../core.cjs');

onPayload((payload) => {
  const roots = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
  const projectDir = [payload.cwd, ...roots].find((p) => typeof p === 'string' && p);
  // No project known: the rules still apply, but there is nothing to nudge about.
  const text = projectDir ? sessionContext(projectDir) : RULES.join('\n');

  process.stdout.write(JSON.stringify({
    injectSteps: [{ systemMessage: { systemMessage: text } }],
  }));
});
