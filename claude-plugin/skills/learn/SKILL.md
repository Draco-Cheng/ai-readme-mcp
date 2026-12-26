---
name: learn
description: Turn a bug fix, incident or review finding into a recorded AI_README rule, so the next agent avoids it and the check skill can catch it. Use after fixing a bug, for "learn from this", "record this lesson", "what rule would have prevented this", or at the end of a post-mortem.
argument-hint: "[what went wrong, or a commit / PR to learn from]"
user-invocable: true
# Writes rules: run only when the user asks, never after every fix on its own.
disable-model-invocation: true
allowed-tools: mcp__plugin_ai-readme_ai-readme-manager__get_context_for_file mcp__plugin_ai-readme_ai-readme-manager__update_ai_readme mcp__plugin_ai-readme_ai-readme-manager__validate_ai_readmes Bash(git log:*) Bash(git show:*) Bash(git diff:*) Bash(gh pr view:*) Bash(gh pr diff:*) Read Grep Glob
---

# AI_README learn

A fixed bug is a lesson only once it is written where the next agent will
read it. This skill turns one mistake into at most one rule, records it
through `update_ai_readme`, and leaves a test case for the `check` skill.

## Step 1: Understand the mistake

From the argument, the conversation, or the commit / PR named:
- What went wrong, as observed (the symptom, not the fix).
- The root cause: which non-obvious fact was missed.
- Which files the fix touched.

If the cause is still unclear, stop and say so. A rule written from a
guess teaches the wrong lesson.

## Step 2: Decide whether it earns a rule

Record a rule only when ALL hold:
1. **Non-obvious**: an agent reading the code alone would make the same
   mistake. If the code now makes the mistake impossible (a type, a test,
   a guard), the code is the lesson -- record nothing and say why.
2. **Recurring**: the same trap can be hit again by a different change,
   not only by re-reverting this exact line.
3. **Not already recorded**: call `get_context_for_file` on the fixed
   files. If a rule already covers it, the rule was there and was missed:
   say so, and consider sharpening that rule instead of adding one.

A lesson about one line of one file is a code comment on that line, not a
rule. Propose the comment instead.

Most bug fixes do not earn a rule. Saying "no rule needed, because ..." is
a valid outcome.

## Step 3: Write the rule

- One bullet, one fact. Fragments, not prose.
- State the trap and the rule, plus the why ONLY if it stops a future agent
  from "fixing" it back: "Money renders via `moneyDigits(currency)`, NEVER
  a literal digitsInfo -- a max-0 format rounded $1.50 to USD 2".
- Make it checkable from a diff: name the file, symbol or pattern it is
  about, so the `check` skill can tell when a change falls under it.
- A rule that ties two directories together is recorded once and names the
  other side's file path: "keep X in sync with `other/dir/y.ts`". It is then
  shown to whoever edits that file.
- A rule about a field names it as `Type.field`: "`Order.total` never changes
  after payment". The `check` skill then gets it for any changed file that
  sets the field, wherever that file is.
- Place it in the README closest to the files it governs, under the
  section that names its scope.

Show the user the rule and its target README, then record it with
`update_ai_readme`. Never write an AI_README with Write or Edit. If the result
lists rules already recorded elsewhere on the same subject, settle those too:
show the user any that contradict the new rule, and fix or delete them.

## Step 4: Leave a check case

Give the user a minimal planted violation for this rule: a 2-5 line diff
that breaks it, against the file it governs. The `check` skill should flag
it; keeping these cases is how its accuracy is measured over time. Do not
apply the diff.

## Report

- The mistake and its root cause, one line each.
- Rule recorded (README path and the bullet), or "no rule" and why.
- The planted-violation diff for the check skill.
- One next-step line when a rule was recorded: the `check` workflow now
  catches this rule on future diffs, and the planted diff above is a test
  for it. Suggest it; do not run it.
