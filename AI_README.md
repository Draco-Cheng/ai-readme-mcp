# AI_README

TypeScript ESM MCP server. Tests via `tsx --test` (NOT vitest).

## Conventions
- ESM imports need `.js` extensions
- Zod schemas in tool files, NOT core. Tool handlers parse, then delegate to core — no business logic in tools
- `src/core/` imports only `src/types/` — never `src/tools/`
- No LLM calls in any tool — host model judges
- Print README text/paths ONLY via `printable()` — GitHub runner executes `::cmd::` lines
- Writes go through `resolveReadmeForWrite()` ONLY: target must be named AI_README.md and stay inside projectRoot after symlinks (awesome-copilot rejected 1.12.4 for this)
- README writes keep CRLF/LF via `src/core/lineEndings.ts`
- ALL tools take `projectRoot`: config via `loadConfig(projectRoot)`, relative read paths via `resolveInProject()`. NEVER process cwd (server cwd ≠ project). Only exception: `guidanceLevel`, read from cwd at startup (ListTools has no projectRoot)
- `tokenBudget` = ONE knob, a TARGET not a cap: all tiers derive from it (`src/core/budget.ts`); nudge at 1.0×, error at 2×, never rejected
- `excludePatterns` = "no READMEs here", NOT "files absent" — getContext returns no-README (else LLM calls init); stale-reference checks ignore it. Config AUGMENTS defaults, per-call REPLACES
- Cross-README warnings: MISS beats false alarm — nothing suppresses one, `--strict` fails CI. See docs/DESIGN_DECISIONS.md
- Init demand ONLY when project has zero READMEs — else agent re-inits a set-up project
- Scanner `dot: true` — else AI_READMEs under dot-dirs (`.github/`) are invisible
- Each test file uses its own `tests/temp-<name>` dir — files run in parallel; a shared dir gets deleted mid-test

## Release
- ALL changes reach main via PR, version bumps too
- Release: bump PR (`npm version` only) → merge → run Release workflow. See scripts/AI_README.md
- `release` branch: moved ONLY by release.yml, never by hand
- ClawHub publish scans `./clawhub/plugin` only
- Any .md edit: code-fence count MUST be even — odd = npm silently won't render README
