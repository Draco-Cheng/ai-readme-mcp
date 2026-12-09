# AI_README

TypeScript ESM MCP server (Node >=18). Bundled via `tsup`. Tests via `tsx --test` (NOT vitest).

## Conventions
- ESM imports need `.js` extensions
- Zod schemas defined in tool files, NOT in core
- Tool handlers parse with zod then delegate to core class — no business logic in tool files
- No LLM calls in any tool (compress, get_rules_for_diff) — host model judges
- Scanner `dot: true` — else `.github/AI_README.md` invisible
- Init demand ONLY when project has zero READMEs — else agent re-inits a set-up project
- Stale-reference existence uses `DEFAULT_EXCLUDE_PATTERNS`, NEVER project `excludePatterns` (= "no READMEs here", not "files absent")


- Token budget: ONE knob `tokenBudget` (.aireadme.config.json, default 400) — all thresholds/tiers derive from it via `src/core/budget.ts`, never hardcoded.
- ALL tools (incl. compress/update) require `projectRoot` + read config via `loadConfig(projectRoot)` — one path, no walk-up/guessing.
- `tokenBudget` = TARGET not hard cap — crossing it triggers light nudge (1.0× on purpose, no silent band); error = 2×; never rejected (hence NOT named `maxTokens`).
- `excludePatterns`: scanner skips + `getContextForPath` short-circuits (NO README, not "missing" — else LLM calls init). Config AUGMENTS defaults, per-call REPLACES; via `resolveExcludePatterns()`.
- Test files run in PARALLEL; each must use its own `tests/temp-<name>` dir — a shared temp dir lets one suite's after() rm() delete another's fixture mid-test.

- `guidanceLevel` (config, high default|medium): read SYNC from cwd at startup — ListTools has no projectRoot yet. See src/core/verbosity.ts.
## Cross-directory dependencies
`src/tools/` imports from `src/core/` and `src/types/`. `src/core/` imports from `src/types/` only. No circular dependencies.

## Release Conventions
- ALL changes reach main via PR — release version bumps too. Never push main directly.
- Release: bump PR → merge → Actions → Release → Run workflow on main. Workflow tags after npm publish.
- CLAWHUB publish scans `./clawhub/plugin` only — `.claude/` and src stay out
- After editing any .md, before publish: code-fence count MUST be even (grep the fence marker). Odd = unbalanced fences → npm silently won't render the README.

- Over-budget: dominant section (≥40%) → SPLIT; else ≥6 sections → RESTRUCTURE (split dir by feature, needs user confirm); else REWRITE. Dominant check wins over section count.

- Version lives in 8 places — `npm run version:sync` propagates, CI blocks drift. See scripts/AI_README.md.
- `release` branch = Claude directory's tracked branch. Advanced ONLY by release.yml after npm publish succeeds — never push it by hand (plugin pins exact npm version; unpublished pin breaks every directory user).
