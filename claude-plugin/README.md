# AI README Manager

Project memory for Claude Code. This plugin keeps a project's conventions, traps and hard-won lessons in `AI_README.md` files next to the code. Claude reads the relevant file before it works on code. When it learns something worth keeping, it records it there.

The plugin replaces the manual setup of registering the MCP server and pasting rules into `CLAUDE.md`. You install it once, and every session has the tools and the rules.

## What the plugin includes

- **MCP server (`ai-readme-manager`)**: tools to discover, read, initialize, update, validate and compress `AI_README.md` files, and to list the rules that apply to a diff.
- **Session rules**: a `SessionStart` hook adds the operating rules to each session, so Claude checks the conventions before it changes code.
- **Edit guard**: a `PreToolUse` hook blocks direct `Write`, `Edit` and `NotebookEdit` calls on files named `AI_README.md`. Claude makes those changes through `update_ai_readme` instead, which validates them and detects conflicts.
- **Skill (`/ai-readme`)**: audits, compresses or restructures `AI_README.md` files, and helps decide whether a convention is worth recording.
- **Skill (`/ai-readme:check`)**: checks a diff (branch, staged, a ref range or a PR) against the project's recorded rules and reports violations, cross-file rules where only one side changed, unclear rules, and stale rules, including rules the change itself leaves outdated. Report-only. Claude runs it when you ask for a rule check, not on its own before a push. It does not replace a general code review: bugs, security and style are out of scope.
- **Skill (`/ai-readme:learn`)**: after a bug fix, decides whether the mistake earns a rule, records it through `update_ai_readme`, and gives a planted-violation diff the `check` skill should catch. It writes rules, so it runs only when you invoke it.

## What the plugin runs, reads and writes

- **Downloads from npm**: the MCP server starts with `npx`, which downloads the `ai-readme-mcp` package from the public npm registry. The version is pinned to an exact release in `.mcp.json`.
- **No network calls of its own**: the MCP server and the hooks do not send project data anywhere. The server reads and writes local files only.
- **Files it writes in your project**:
  - `AI_README.md` files, only when Claude calls `init_ai_readme` or `update_ai_readme`.
  - A marker file in the plugin's own data folder (`~/.claude/plugins/data/`), never in your project. The session hook writes it the first time it suggests creating an `AI_README.md`, so the suggestion appears only once per project.
- **Commands the `check` and `learn` skills run**: `git` commands (`diff`, `log`, `show`, `merge-base`, `rev-parse`, and `fetch` to refresh the base branch) and `gh pr diff` / `gh pr view` for a PR target. `git fetch` and `gh` contact your own git remote and GitHub with your existing credentials. Nothing is sent anywhere else.
- **Hooks**: both hooks are plain Node.js scripts in `src/hooks/` (`claude/` for Claude Code, `copilot/` for Copilot, `antigravity/` for Google Antigravity, shared logic in `core.cjs`). They read the hook input from the client and print a result. They start no other programs.

## Install

In Claude Code 2.1.275 or later:

```
/plugin install ai-readme --marketplace Draco-Cheng/ai-readme-mcp
```

On older versions, run `/plugin marketplace add Draco-Cheng/ai-readme-mcp`, then `/plugin install ai-readme@ai-readme`.

## Requirements

Node.js 18 or later, with `npx` available on your `PATH`.

## Usage

After you install the plugin, start a new session. Ask Claude to set up conventions for the project, or run `/ai-readme init`. Claude then reads and updates `AI_README.md` files as it works. Before you push, run `/ai-readme:check` to review the branch against the recorded rules.

Full documentation: https://github.com/Draco-Cheng/ai-readme-mcp

Privacy policy: [PRIVACY.md](PRIVACY.md)

## License

MIT
