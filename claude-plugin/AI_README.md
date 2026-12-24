# AI_README — claude-plugin

Plugin for Claude Code + Copilot + Antigravity (both Agent Plugins): MCP server + hooks + skills. Separate from `clawhub/` (OpenClaw).

## Traps
- Hook scripts MUST be `.cjs` (root is `"type": "module"`). `node --check` does NOT catch a `.js` hook.
- Guard hook is `type: "command"`, NOT `mcp_tool` — mcp_tool silently passes when the server is down.
- Path match splits on both separators, NOT a regex char class — backslash escaping silently decays to `[\/]`, unguarding Windows paths.
- SessionStart stdout = plugin's CLAUDE.md substitute. Plugin-root CLAUDE.md is never loaded as project context.
- Two manifests: `.claude-plugin/plugin.json` + `.mcp.json` = Claude Code; root `plugin.json` + `mcp.json` = Agent Plugins 1.0 (Copilot, Antigravity). Change metadata in both.
- One plugin folder for all clients — never split: rules + skills would drift. Only hook adapters are per-client; shared text lives in `src/hooks/core.cjs`.
- Copilot hooks: `com.github.copilot/hooks/hooks.json` (Agent Plugins manifest has no `hooks` key). Top-level JSON only; plain text ignored.
- Copilot guard has no matcher — write-tool names differ per client.
- Copilot CLI preToolUse payload = `toolCalls: [{name, args}]` batch, NOT documented `toolName`/`toolArgs`. Verify hook changes against `~/.copilot/session-state/*/events.jsonl`.
- Root `hooks.json` = Antigravity ONLY, its native format. MUST stay at plugin root.
- Antigravity PreToolUse: allow = NO output. `{}` or a crash = deny, contrary to its docs (verified 2.38.0).
- Antigravity hook process cwd = plugin folder, NOT the project — take project dir from payload.
- Plugin-shipped MCP tools are `mcp__plugin_ai-readme_ai-readme-manager__<tool>`, NOT `mcp__ai-readme-manager__<tool>` (that name only matches a hand-added server) — `allowed-tools` with the short name pre-approves nothing.

## Conventions
- Every hook failure path exits clean with no output (= allow). Claude: a throw adds noise. Copilot, Antigravity: a crashed pre-tool hook = deny.
- Nudges write a marker file, shown once per project. Never nag every session.
- Markers go in the plugin data dir — NEVER in the user's repo.
- Auto-init on purpose: missing AI_README → Claude runs `init_ai_readme` without asking, then tells user which files it created + they can delete them. Do NOT soften to "offer" — most users never read setup docs; an un-initialized plugin looks broken.
- Skill delegates to MCP tools only; no reimplemented file logic, no Write/Edit in `allowed-tools`.
- `learn` has `disable-model-invocation` (writes rules); `check` deliberately does NOT — report-only, and a user asking "did I break a rule?" must reach it.
- `check`/`learn` SKILL.md bodies ARE the MCP prompts too (read at runtime, npm ships `claude-plugin/skills`) — write them client-neutral, never plugin-only steps. See src/core/prompts.ts.
