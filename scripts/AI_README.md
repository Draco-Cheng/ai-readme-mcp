# AI_README — scripts

Release tooling. `.cjs` because root package.json is `"type": "module"`.

## Version sync
- Version lives in 6 places; `package.json` is source of truth.
- `npm version` auto-runs sync via the `version` script — synced files land in the same commit + tag.
- `claude-plugin/.mcp.json` npx pin breaks users if it names an unpublished version (others only mislabel).
- sync rewrites by regex, not JSON round-trip — round-trip reformats hand-edited files into the diff.

## Release
- npm publish via OIDC trusted publishing — no token, no secret. Needs `id-token: write` + Node >=22.14 + npm >=11.5.1.
- Claude plugin needs NO publish step. Repo marketplace reads main; Claude directory reads `release` branch.
- Merge to main can briefly pin an unpublished npm version — accepted for repo-marketplace users only. Directory users stay safe because `release` moves after npm publish.
- release.yml releases the version package.json names. Run workflow refuses if that tag exists (= no bump merged).
- Pushing a matching v* tag by hand still triggers it.
