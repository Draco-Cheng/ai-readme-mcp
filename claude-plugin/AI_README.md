# AI_README — claude-plugin

Claude Code plugin: bundles the MCP server + hooks + skill. Separate from `clawhub/` (OpenClaw).

## Traps
- Hook scripts MUST be `.cjs` — root package.json is `"type": "module"`, so `.js` hooks die with `require is not defined`. `node --check` does NOT catch this (ignores module type).
- Guard hook is `type: "command"`, NOT `type: "mcp_tool"` — mcp_tool hooks degrade to a silent non-blocking error when the server is down, disabling the gate exactly when MCP tools are unreachable.
- Path match compares basename after splitting on both separators. A literal backslash in a regex char class needs 4 backslashes in a string literal and silently decays to `[\/]` (forward slash only) → stops guarding Windows paths.
- SessionStart stdout = plugin's CLAUDE.md substitute. Plugin-root CLAUDE.md is never loaded as project context.
- Two manifests: `.claude-plugin/plugin.json` + `.mcp.json` = Claude Code; root `plugin.json` + `mcp.json` = Agent Plugins 1.0 (Copilot etc.). Change metadata in both.
- Same hook scripts, two configs. Copilot's = `com.github.copilot/hooks/hooks.json` (Agent Plugins manifest takes no `hooks` key).
- Copilot hooks pass `--copilot`: top-level JSON output, not `hookSpecificOutput`. Plain text ignored.
- Copilot guard has no matcher — write-tool names differ per client.
- Plugin-shipped MCP tools are `mcp__plugin_ai-readme_ai-readme-manager__<tool>`, NOT `mcp__ai-readme-manager__<tool>` (that name only matches a hand-added server) — `allowed-tools` with the short name pre-approves nothing.

## Conventions
- Every hook failure path falls through to allow — a hook that throws blocks nothing but still adds noise.
- Nudges write a marker file, shown once per project. Never nag every session.
- Markers go in `CLAUDE_PLUGIN_DATA`, keyed by project path hash — NEVER in the user's repo (left an untracked `.claude/` in every project).
- Auto-init on purpose: missing AI_README → Claude runs `init_ai_readme` without asking, then tells user which files it created + they can delete them. Do NOT soften to "offer" — most users never read setup docs; an un-initialized plugin looks broken.
- Skill delegates to MCP tools only; no reimplemented file logic, no Write/Edit in `allowed-tools`.
- `check`/`learn` SKILL.md bodies ARE the MCP prompts too (read at runtime, npm ships `claude-plugin/skills`) — write them client-neutral, never plugin-only steps. See src/core/prompts.ts.
