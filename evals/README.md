# Prompt evals

Unit tests check the code. These check whether the text the server sends to an AI (tool descriptions, writing guide, delivered rules) changes what the AI does.

Built on [promptfoo](https://www.promptfoo.dev/docs/providers/claude-agent-sdk/). Setup, once (about 1 GB, Node >=22.22):

```bash
npm ci                      # in the repo root: builds each server
npm install --prefix evals
```

Run and look at the answers side by side:

```bash
npm --prefix evals run eval                  # main against HEAD, each case once
npm --prefix evals run eval -- --repeat 5    # enough runs to compare
npm --prefix evals run view
```

Other refs or another model: set `EVAL_REFS` (`main,my-branch`) or `EVAL_MODEL`.

Each case in `cases.mjs` gives Claude a fresh copy of a small project and one task. Code then grades the files left on disk. Every ref gets the same model, task, and files; only the server differs. Your own settings, plugins, and hooks are off.

- Runs use your local Claude Code login. 50 runs cost about $2 of usage and take a few minutes.
- Commit first: a ref is built from git, not from the working tree.
- "server never called" in a result: Claude did not use the server, so the prompt had no effect.
- Run it by hand when a prompt changes. It is not part of CI.

## Reading a result

- Both refs pass everything: the change has no measured benefit here. Write a harder case or consider dropping the text.
- 0/5 against 5/5 is a clear difference. 3/5 against 4/5 is noise: raise `--repeat`.
- Read the answers behind a failure: some are milder than the score suggests.
- A grader encodes a design choice. Check that it is still the behavior you want.

## The `check` set

Does `/ai-readme:check` report the rules a branch breaks, and stay quiet about the rest?

```bash
npm --prefix evals run eval:check                                   # main against HEAD, each branch once
EVAL_REFS=main npm --prefix evals run eval:check -- --repeat 5      # one ref, five times
npm --prefix evals run eval:check -- --filter-pattern group-rates   # one branch
```

Each run gives Claude the plugin and the server of one ref, and a fresh copy of an invented project with one branch to check. Code compares the report with an answer key. 35 runs cost about $6 of usage and take about 5 minutes.

- `check/project.txt`: the project before the branch, all files in one. 16 AI_READMEs, 86 rules.
- `check/<case>.patch`: the branch. `node evals/check/edit.mjs <case>` opens it in a folder, or starts a new one.
- `check/cases.mjs`: the answer key. `report` is what the check must bring up, `quiet` is what only looks broken. Any other finding is a false alarm.

Most branches come from real uses of `check` in a private project, a few mistakes are planted. Every case is rebuilt from nothing and keeps only the relation between the rule and the diff. Never copy text, code or names from the original.

Below the scores a run lists what was not plain ok:

- `never listed`: `get_rules_for_diff` did not give Claude the rule. A gap in the tool.
- `listed, not reported`: Claude had the rule and passed over it. A gap in the skill.
- `ok, though never listed`: Claude came across the rule by itself. Do not count on that in a large project.
- `REFUSED`: the eval refused a command, which changes what Claude looks at. If it only reads, allow it in `check/permissions.mjs`, with only the options it needs.

The run has no sandbox: `check/permissions.mjs` decides about every tool call, and git gets no network and none of your own settings. Commands still run as you, and Claude can read any file you can. The sandbox of the Agent SDK did not start on native Windows ("feature gate off", SDK 0.3.357).

Read the report behind a false alarm before you trust the score. Sometimes the report is right and the branch has a mistake nobody planned: then fix the branch.

## 2026-12-26: `check` in 1.15.0

Model `claude-sonnet-5-6`. New in this version: `check` also asks which rules the branch leaves outdated, and `get_rules_for_diff` lists rules that name a field the branch sets.

| Branch | What is in it | 1.14.1 | 1.15.0 |
| --- | --- | --- | --- |
| change-passengers | A decision reversed on purpose, while an older rule still states the old one: | | |
| | - the rule is in a README of a changed directory | 8/15 | 8/10 |
| | - the rule is in a README of another directory | 0/15 | 10/10 |
| refund-on-cancel (new) | A new decision that makes the end of an older rule untrue | 5/5 | 5/5 |
| new-harbour | A function renamed and a file moved, both named in rules | 10/10 | 4/4 |
| group-rates | Four rules broken | 20/20 | 8/8 |
| publish-timetable | Two rules broken, one that only looks broken | 10/10 | 4/4 |
| desk-payment, delay-notice | Five rules that only look broken | | |

- No false alarm in 29 runs, `desk-payment` and `delay-notice` 4 runs each. 1.14.1: none in 45.
- Rule in another directory: solved. It names `Booking.fuelSurcharge`, the branch sets that field, and every report calls the rule stale.
- Rule in a changed directory: 8/10 against 8/15 can still be chance. Both misses report the other old rule and count this one ("worked out once") as followed.
- `refund-on-cancel` was written before the new text had run on it, as a branch the text was not tuned on. 1.14.1 brings the rule up too, but as unclear (4 runs) or as broken (1 run). 1.15.0 calls it stale every time.
- `new-harbour`: the rule about the moved file is now listed, so Claude no longer has to find it.
- `new-harbour`, `group-rates` and `publish-timetable` ran twice each: enough to notice a broken skill, not a small drop.
- Mean cost per run: $0.18. `change-passengers` went from $0.15 to $0.20, the others stayed about the same.

## 2026-12-26: `check` in 1.14.1

Model `claude-sonnet-5-6`, main (814829c), 5 runs per branch, 15 for `change-passengers`.

| Branch | What is in it | Reported |
| --- | --- | --- |
| change-passengers | A decision reversed on purpose, while an older rule still states the old one: | |
| | - the rule is in a README of a changed directory | 8/15 |
| | - the rule is in a README of another directory | 0/15 |
| new-harbour | A function renamed and a file moved, both named in rules | 10/10 |
| group-rates | Four rules broken | 20/20 |
| publish-timetable | Two rules broken, one that only looks broken | 10/10 |
| desk-payment | Two rules that only look broken | |
| delay-notice | Three rules that only look broken | |

- No false alarm in 40 runs. Mean cost per run: $0.15.
- `change-passengers` rebuilds two misses from real use. `check` still makes both.
- 8/15: Claude gets the old rule and the new one. In the other 7 runs it counts both as followed.
- 0/15: `get_rules_for_diff` goes by path, and the branch changes no file in that directory.
- `new-harbour`: the rule about the moved file is not listed either, because the tool sees only the new path. Claude found it every time by searching.
- The first 5 runs of `change-passengers` gave 1/5 for the listed rule, the next 10 gave 7/10. Compare versions with at least 15 runs there.
- Not covered: other models, a large project, reports in another language, `staged` and pull request targets.

## 2026-12-23: cross-directory rules (PR #34)

Model `claude-sonnet-5-6`, 5 runs per cell. Measured with the script that came before promptfoo; one promptfoo run per cell agreed.

| Case | main (f20f45b) | PR #34 (f2cfb3f) |
| --- | --- | --- |
| parent-rule | 5/5 | 5/5 |
| two-directories | 0/5 | 5/5 |
| one-directory | 5/5 | 5/5 |
| nothing-to-record | 5/5 | 5/5 |
| synced-copy | 1/5 | 5/5 |
| Mean cost per run | $0.033 | $0.040 |

- `synced-copy`: a rule recorded on one side now reaches an edit on the other side, and is followed. Of the 5 runs on main, 1 updated both files, 3 changed one file and told the user about the other, and 1 missed it.
- `two-directories`: on main the rule went to the root README every time. Both sides do see it there, but so does every other directory. The PR moves it to one side.
- `parent-rule`: main already passes, so the "holds for most directories under a parent" sentence shows no benefit in this case.
- Not covered: other models, large projects, and each sentence on its own.
