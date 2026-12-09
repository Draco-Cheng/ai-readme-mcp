# Privacy Policy

This policy covers the AI README Manager plugin for Claude Code and the `ai-readme-mcp` MCP server it runs.

## Data we collect

None. The plugin and the MCP server do not collect, transmit or store any data on servers we run. We do not run any servers for this plugin.

## What runs on your computer

- **MCP server**: Claude Code starts the `ai-readme-mcp` server with `npx`, which downloads the package from the public npm registry. The download is between your computer and npm, under npm's own privacy policy.
- **Local files only**: the server reads and writes `AI_README.md` files in the project you open, and reads an optional `.aireadme.config.json`. It makes no network calls of its own.
- **Skill commands**: the `check` and `learn` skills have Claude run `git` and `gh` commands. `git fetch` and `gh pr diff` / `gh pr view` contact your own git remote and GitHub with your existing credentials. Nothing is sent to us.
- **Hooks**: two local Node.js scripts. One prints the plugin's rules at the start of a session. The other blocks direct edits to `AI_README.md` files. They send nothing anywhere.
- **Marker file**: the session hook writes a small marker file in the plugin's own data folder under `~/.claude/plugins/data/`, so it suggests creating an `AI_README.md` only once per project. The file holds the project's path and nothing else. Nothing is written to your project.

## Data Claude receives

The content of `AI_README.md` files and the results of the tools are passed to Claude as part of your session. Anthropic handles that data under its own privacy policy and terms, as it does for any file Claude reads.

## Retention

The plugin keeps no data beyond the marker files above. `AI_README.md` files stay in your project, under your control.

## Children

The plugin is not intended for users under 18.

## Contact

Questions and reports: https://github.com/Draco-Cheng/ai-readme-mcp/issues

## Changes

Changes to this policy are made in this file. Its history is public in the repository.
