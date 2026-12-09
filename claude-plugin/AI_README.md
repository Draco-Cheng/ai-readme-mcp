# AI_README — claude-plugin

Plugin for Claude Code + Copilot (Agent Plugins): MCP server + hooks + skills. Separate from `clawhub/` (OpenClaw).

## Traps
- Hook scripts MUST be `.cjs` — root package.json is `"type": "module"`, so `.js` hooks die with `require is not defined`. `node --check` does NOT catch this (ignores module type).
- Guard hook is `type: "command"`, NOT `type: "mcp_tool"` — mcp_tool hooks degrade to a silent non-blocking error when the server is down, disabling the gate exactly when MCP tools are unreachable.
- Path match splits on both separators, NOT a regex char class — backslash escaping silently decays to `[\/]`, unguarding Windows paths.
- SessionStart stdout = plugin's CLAUDE.md substitute. Plugin-root CLAUDE.md is never loaded as project context.
- Two manifests: `.claude-plugin/plugin.json` + `.mcp.json` = Claude Code; root `plugin.json` + `mcp.json` = Agent Plugins 1.0 (Copilot etc.). Change metadata in both.
- One plugin folder for both clients — never split: rules + skills would drift. Only hook adapters are per-client; shared text lives in `src/hooks/core.cjs`.
- Copilot hooks: `com.github.copilot/hooks/hooks.json` (Agent Plugins manifest has no `hooks` key). Top-level JSON only; plain text ignored.
- Copilot guard has no matcher — write-tool names differ per client.
- Copilot CLI preToolUse payload = `toolCalls: [{name, args}]` batch, NOT documented `toolName`/`toolArgs` — guard read the doc shape and silently allowed everything. Test hook changes against a live session's `~/.copilot/session-state/*/events.jsonl`.
- Plugin-shipped MCP tools are `mcp__plugin_ai-readme_ai-readme-manager__<tool>`, NOT `mcp__ai-readme-manager__<tool>` (that name only matches a hand-added server) — `allowed-tools` with the short name pre-approves nothing.

## Conventions
- Every hook failure path exits clean with no output (= allow). Claude: a throw adds noise. Copilot: a crashed preToolUse = deny.
- Nudges write a marker file, shown once per project. Never nag every session.
- Markers go in `CLAUDE_PLUGIN_DATA`, keyed by project path hash — NEVER in the user's repo (left an untracked `.claude/` in every project).
- Auto-init on purpose: missing AI_README → Claude runs `init_ai_readme` without asking, then tells user which files it created + they can delete them. Do NOT soften to "offer" — most users never read setup docs; an un-initialized plugin looks broken.
- Skill delegates to MCP tools only; no reimplemented file logic, no Write/Edit in `allowed-tools`.
- `check`/`learn` SKILL.md bodies ARE the MCP prompts too (read at runtime, npm ships `claude-plugin/skills`) — write them client-neutral, never plugin-only steps. See src/core/prompts.ts.
