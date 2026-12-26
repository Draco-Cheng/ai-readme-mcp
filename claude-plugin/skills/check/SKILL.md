---
name: check
description: Check a diff against the project's own recorded rules (AI_README files plus root instruction files such as CLAUDE.md / AGENTS.md) and report where it breaks one or leaves one outdated. Use only when the user asks to check or review a change against the project's rules, such as "readme check", "check against AI_README", "did I break a project rule". Do not run it on your own before a push or commit. Not a general code review -- bugs, security and style belong to a general reviewer.
argument-hint: "[branch (default) | staged | <ref>..<ref> | #<pr>]"
user-invocable: true
allowed-tools: mcp__plugin_ai-readme_ai-readme-manager__get_rules_for_diff mcp__plugin_ai-readme_ai-readme-manager__validate_ai_readmes Bash(git diff:*) Bash(git fetch:*) Bash(git merge-base:*) Bash(git rev-parse:*) Bash(gh pr diff:*) Read Grep Glob
---

# AI_README check

Check a diff against the rules this project wrote down for itself. Report
only. Never edit, stage or commit.

## What this is, and what it is not

AI_README files record what an AI gets wrong from the code alone: past
mistakes, invariants that span files, traps. A general reviewer cannot know
them. This skill checks ONLY those rules.

Out of scope, even when you notice it: generic bugs, security, performance,
naming, style. Do not report them here. At the end, one line may suggest a
general code or security review if the diff looks like it needs one.

## Step 1: Pick the target

| Argument | Changed files | Diff to read |
|---|---|---|
| none or `branch` | `get_rules_for_diff` with `base: "origin/main"` (or the repo's default branch) | `git diff $(git merge-base <base> HEAD)` |
| `staged` | `git diff --cached --name-only --no-renames`, passed as `files` | `git diff --cached` |
| `<a>..<b>` | `git diff --name-only --no-renames <a>..<b>`, passed as `files` | `git diff <a>..<b>` |
| `#<n>` | `gh pr diff <n> --name-only`, plus the old path of each moved file (`rename from` in the diff), passed as `files` | `gh pr diff <n>` |

A moved file counts at both paths: rules in the directory it left may still
name it.

For the branch target, run `git fetch -q origin` first, or the merge base is
stale. Find the default branch with `git rev-parse --abbrev-ref origin/HEAD`
if `origin/main` does not exist.

For a large diff, do not read it all at once. Read it per file, in step 3,
only for files that a rule applies to.

## Step 2: Collect the rules

Call `get_rules_for_diff` once. It returns:
- every AI_README covering a changed file, each ONCE, split into rules
  cited as `<README path>:<line>` and grouped by section;
- rules in other READMEs, under "Rules elsewhere". One that names a changed
  file ties it to another directory, so open the other side: this is where
  most *counterpart missing* findings come from. One that names a field a
  changed file sets (`Order.total`) was written beside the model: check that
  it still holds;
- the root instruction files (CLAUDE.md, AGENTS.md, ...), listed but not
  parsed. Read them: their project rules count too;
- stale references: paths those files name that no longer exist;
- changed AI_README files, which are not routed to parent rules. Run
  `validate_ai_readmes` on them instead of checking them rule by rule;
- binary files (skipped) and untracked files, marked `(untracked)`. An
  untracked log, dump or scratch file is not part of the change: skip it.

Do not call `get_context_for_file` per directory for this: it repeats the
whole parent chain on every call. Never call `init_ai_readme` from this
skill.

If the tool is unavailable, list READMEs with `git ls-files '*AI_README.md'`
and take, for each changed file, the README in its directory and in every
parent directory.

## Step 3: Check each rule

For each rule, decide first whether it applies: does the diff touch the
thing the rule is about? Most rules will not apply. Skip them quietly.
A repo-wide rule ("comments in English", "no emoji") applies only when the
diff adds the thing it governs (a comment, user-facing text).

For a rule that applies, read the relevant hunks and classify it:

- **violation**: the diff does what the rule forbids, or skips what it
  requires.
- **counterpart missing**: the rule ties two places together ("keep X in
  sync with Y", "a change to X also needs Y"), the diff changes one side,
  and the other side is not in the diff. Open the other side and check it
  before reporting. If it is already consistent, it is not a finding.
- **stale rule**: the README needs an update, not the code. The rule names a
  file, symbol or flag that the diff removes or renames, the tool listed it
  under stale references, or the diff reverses what it says.
- **ok**: the rule applies and the diff follows it. Count it, do not list it.

Then turn the question around: once this diff is merged, which rule is no
longer true? A branch that reverses a decision on purpose looks clean, because
its code follows the new rule, while an older one still tells the next reader
the opposite. Compare every rule the diff adds or edits, and every behavior it
changes, with the older rules on the same subject. An older rule that no
longer holds the way most readers would take it is not ok:

- The diff records the new decision (it adds or edits a rule): **stale rule**.
  Quote both rules.
- It does not: **violation**.

Rules for judging:

- A finding must quote its rule. No quoted rule, no finding.
- One rule is one bullet, even when the bullet holds two facts. Report one
  finding per bullet, naming every fact of it the diff breaks.
- Judge the rule as written. Do not stretch a rule to cover a nearby case;
  if the case is unclear, put it under "unclear rules", not "findings".
- A rule's section heading is part of its scope. When the heading could
  mean more than one file or page and the diff touches the other one, that
  is an unclear rule, not a finding.
- Read the README as it is at the diff's head. A rule the diff itself adds
  still applies to the rest of the diff.
- Check the code, not the commit message or PR text.
- Only report what the diff introduces. A violation already on the base
  branch is out of scope, unless the diff edits those exact lines.

## Step 4: Report

Write the report in the user's language. Use this shape:

```
readme-check: <target>, <N> files, <R> rules applied (<K> ok)

Findings
1. [violation] src/x.ts:42
   Rule (src/AI_README.md:12): "<rule, verbatim>"
   <one sentence: what the diff does against it>
2. [counterpart missing] ...

Unclear rules
- web/AI_README.md:30: "<rule>" -- <why it could not be judged>

Stale rules
- api/AI_README.md:8: "<rule>" -- <what is gone, or what the diff makes untrue>
```

- Order findings: violation, then counterpart missing.
- A rule that requires work in a file the diff does not touch ("always
  update X") has no line to cite: give the file path and `(not in diff)`.
- If a rule names a path that does not exist but the intended one is
  obvious (`doc/` vs `docs/`), judge against the intended path, and also
  list the rule under "Stale rules".
- With no findings, say so in one line, and still give the counts.
- Omit an empty section.
- "Unclear rules" and "Stale rules" are the feedback loop: suggest
  rewriting them through `update_ai_readme`; do not do it.
- End with at most two next-step lines, only those that apply. Suggest
  them; do not run them:
  - A finding that was a real mistake no rule caught clearly enough: the
    `learn` workflow can turn it into a sharper rule.
  - Changed AI_README files listed by `get_rules_for_diff`: run
    `validate_ai_readmes`.
