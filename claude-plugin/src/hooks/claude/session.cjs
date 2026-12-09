#!/usr/bin/env node
// Claude Code SessionStart hook: inject the AI_README operating rules.
//
// A plugin cannot ship a CLAUDE.md (plugin-root CLAUDE.md is never loaded as project
// context). SessionStart stdout is injected instead, which is what makes these rules
// always-on without the user pasting anything into their own CLAUDE.md.

'use strict';

const { sessionContext } = require('../core.cjs');

process.stdout.write(sessionContext(process.cwd()));
