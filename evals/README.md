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
