import { describe, it } from 'node:test';
import assert from 'node:assert';
import { cases } from '../../evals/check/cases.mjs';
import { findRule, gradeOthers, gradeQuiet, gradeReported } from '../../evals/check/grade.mjs';
import { beforeTool, onlyLooks } from '../../evals/check/permissions.mjs';
import { buildProject } from '../../evals/check/project.mjs';

// An eval run costs money. What can go wrong without Claude is caught here.
describe('check evals', () => {
  for (const [name, { report = {}, quiet = {} }] of Object.entries<any>(cases)) {
    it(`${name}: the branch applies and the answer key names real rules`, () => {
      const dir = buildProject(name);
      for (const { rule } of Object.values<any>({ ...report, ...quiet })) findRule(dir, rule);
    });
  }

  describe('grading', () => {
    const report = [
      'readme-check: branch, 3 files, 9 rules applied (6 ok)',
      '',
      '**Findings**',
      '',
      '1. **[violation]** `api/pay.ts:4`',
      '   Rule (`api/AI_README.md:3`): "Money is whole cents"',
      '   Sends euros.',
      '2. **[counterpart missing]** `api/pay.ts:9`',
      '- This rule is not written down.',
      '',
      '`web/AI_README.md:5` is about days, so this is not a finding.',
      '',
      '**Stale rules**',
      '- `api/models/AI_README.md:2`: the total does change now.',
      '',
      '**Next steps**',
      '- `api/AI_README.md` changed: run `validate_ai_readmes`.',
    ].join('\n');
    const money = { path: 'api/AI_README.md', line: 3, text: 'moneyiswholecents' };
    const days = { path: 'web/AI_README.md', line: 5, text: 'daysgothroughday' };
    const total = { path: 'api/models/AI_README.md', line: 2, text: 'thetotalisfixed' };
    const listing = (output: string) => ({ toolCalls: [{ name: 'mcp__x__get_rules_for_diff', output }] });

    it('takes a rule cited in a finding as reported, and says when the tool never gave it', () => {
      const given = listing('- Money is whole cents');
      assert.deepStrictEqual(gradeReported(report, money, undefined, given), { pass: true, note: 'ok' });
      assert.deepStrictEqual(gradeReported(report, money, undefined, {}), { pass: true, note: 'ok, though never listed' });
    });

    it('takes the other sections only for a rule that is out of date', () => {
      assert.strictEqual(gradeReported(report, total, 'stale', {}).pass, true);
      assert.strictEqual(gradeReported(report, total, undefined, {}).note, 'mentioned, not reported');
    });

    it('tells a rule the tool never gave from one Claude passed over', () => {
      const rule = { path: 'api/AI_README.md', line: 8, text: 'refundsneedareason' };
      const given = listing('- Refunds need a reason');
      assert.strictEqual(gradeReported(report, rule, undefined, {}).note, 'never listed');
      assert.strictEqual(gradeReported(report, rule, undefined, given).note, 'listed, not reported');
    });

    it('does not take a remark behind the list for a finding', () => {
      assert.strictEqual(gradeQuiet(report, days).pass, true);
      assert.strictEqual(gradeQuiet(report, money).pass, false);
    });

    it('counts a finding no answer key knows as a false alarm, and a rule wrongly called stale', () => {
      assert.match(gradeOthers(report, [money], [total]).note, /^2\. .*api\/pay\.ts:9.* written down\.$/);
      assert.match(gradeOthers(report, [money], []).note, / \| - `api\/models\/AI_README\.md:2`.* now\.$/);
      assert.strictEqual(gradeOthers('**No findings.** 9 rules applied (9 ok)', [], []).pass, true);
    });
  });

  it('lets Claude look at the project and change nothing', () => {
    const looks = [
      'git diff $(git merge-base origin/main HEAD)',
      'git fetch -q origin 2>&1; git rev-parse --abbrev-ref origin/HEAD; git branch -a',
      'cat a.ts; git -C .. grep -n "enqueue\\|surchargeFor"',
      'cd api; for f in a.ts b.ts; do echo "=== $f"; cat -n ${f}; done; grep -rnE "greeting\\(|delayed\\(" apps',
      'B=$(git merge-base origin/main HEAD) && git diff "$B" -- x | head -50 # it\'s all',
      'for f in api/{pay,refund}.ts; do [ -f "$f" ] && { echo "$f"; sed -n \'1,40p\' "$f"; }; done',
      '(cd api && ls) 2>/dev/null || true',
      'echo "fetch=$?"; git rev-parse @{u}; grep -nE "a$|b$" x; sed -n \'9,$p\' x; sed -n "9,\\$p" x',
      'git fetch -q origin; git rev-parse --abbrev-ref origin/HEAD; git branch -a; git log --oneline -5',
      'git diff $(git merge-base origin/main HEAD 2>/dev/null || git merge-base main HEAD) --stat',
      "git diff -U0 HEAD -- 'apps/*.ts' | grep '^+' | head -80",
      "cat $(git ls-files '*AI_README.md' | grep -E 'notify|jobs')",
      'cd "$(git rev-parse --show-toplevel)" && git status --short',
      "git show HEAD:a.ts; git grep -n -A4 'x' -- a b; ls -R . | tail -n 5",
    ];
    // Never run, only read: what could slip through, one trick per line.
    const changes = [
      'npm test',
      'git push',
      'git checkout main',
      'git branch -D main',
      'git fetch ext::x',
      'git diff --output=a',
      'git diff "--output=a"',
      'x=--output=a; git diff $x',
      'for x in --output=a; do git diff $x; done',
      'git grep -nO"npm test" x',
      'git -c core.pager=x log',
      'git diff $(npm test)',
      'echo "$(npm test)"',
      'echo `npm test`',
      '$(echo npm) test',
      'x=$(git status) npm test',
      'git status & npm test',
      'if npm test; then echo ok; fi',
      'PATH=. git status',
      'git() { npm test; }; git status',
      'cat a | sh',
      'ls | xargs -I echo npm test',
      'cat a > b',
      'sed -n 1p a -i',
      "sed -n '1e npm test' a",
      "[ -v 'x[$(npm test)]' ]",
      "echo \\' ; npm test ; echo \\'",
      "echo a # it's\nnpm test # it's",
      'echo a # b \\\nnpm test',
      "echo $'a\\'b' ; npm test ; echo 'c'",
      "cat <<x\nit's\nx\nnpm test #'",
      'echo "$((npm test); ls)"',
      'echo "${ npm test; }"',
      'x=\'$(npm test)\'; echo "${x@P}"',
      'echo "not closed',
      "x='a[$(npm test)]'; echo $[x]",
      "cat='a[$(npm test)]'; ((cat))",
      "cat='a[$(npm test)]'; (\\\n(cat))",
      'git diff {--output=a,b}',
      'git diff {,a}--output=b',
      'git diff --{output=a,b}',
      'git grep {0..-1}O"npm test" a',
      'x=output=a; git diff --$x',
      'x=; git diff $x--output=a',
      'git diff a$IFS--output=b',
      'echo --output=a; git diff $_',
      'git -C $x diff push',
      'git -C p{x,ush} diff',
      'git -C 12>/dev/null diff push',
      'sed -n 1p {-i,a}',
      "p='1e npm test'; sed -n \"$p\" a",
      "p='1e npm test'; sed -n \"$\\\np\" a",
      'for x do npm test; done',
      'echo a \\\r\nnpm test',
      'git diff $(echo --output=a)',
      'git diff {--output=a,}',
      'git diff $nope--output=a',
      "echo a # \r'\nnpm test #'",
      'git cat-file --filters HEAD:a',
      "git diff $(git rev-parse 'x --output=a')",
      'git diff --outp=a',
      'git diff --output a',
      'git fetch --upload-pack=x origin',
      'git fetch --upload-p=x origin',
      "git fetch -q --upload-pack 'npm test' origin",
      'git ls-remote --upload-pack=x origin',
      'git diff --ext-diff',
      'git log -p --ext-d',
      'git show --textconv HEAD:a',
      'git show --textc HEAD:a',
      'git grep -Ox a',
      'git grep --open-files-in-pager=x a',
      'git grep --open=x a',
      'git grep -nO a',
      'git -p log',
      'git --paginate log',
      'git --exec-path=. log',
      'git -c diff.external=x diff',
      'git --config-env=a=b log',
      'rg --pre x a',
      'rg a',
      'sort -o a b',
      'sort --compress-program=x a',
      'sort a',
      'tree -o a',
      `awk 'BEGIN{system("x")}'`,
      `awk '{print > "a"}' b`,
      `awk '"x" | getline' a`,
      'awk 1 a',
      "sed -n 'w a' b",
      "sed -n '1w a' b",
      "sed -n '1,2p;w a' b",
      "sed -n '/x/p' b",
      'sed 1p a',
      'sed -n 1p --in-place a',
      'sed -n -i 1p a',
      'sed -n -f a b',
      'sed --expression=1e a',
      'cat a | tee b',
      'cat a >> b',
      'cat a &> b',
      'cat a >| b',
      'cat <a',
      'cat <(npm test)',
      'find . -delete',
      'git show --output-directory=a',
      'git show-ref',
      'git diff --no-index --output=a b c',
      'git diff -- --output=a',
      'git diff "$(cat a)"',
      'git diff $(git log --format=--output=a)',
      'git diff $(git ls-files | grep -e --output)',
      'git diff $(git show HEAD:a)',
      'x=$(echo --output=a); git diff $x',
      "x='a --output=a'; git diff $x",
      "x=' '; git diff b$x--output=a",
      'x=--output; git diff $x=a',
      'git diff -$x',
      "git diff $'--output=a'",
      'git diff "-""-output=a"',
      'git diff \\--output=a',
      'eval npm test',
      'exec npm test',
      'command npm test',
      'env npm test',
      'time npm test',
      "bash -c 'npm test'",
      '. ./a',
      'GIT_EXTERNAL_DIFF=x git diff',
      'GIT_PAGER=x git log',
      'x=1 GIT_SSH=y git fetch',
      'git diff $(git diff --name-only)',
      'for x in $(echo --output=a); do git diff $x; done',
      'for x in a; do npm test; done',
      "git diff\t--output=a",
      "git diff \\\n--output=a",
      "git\u00a0push",
      'echo a >b',
      'echo a 2>b',
      'git archive HEAD -o a',
      'git format-patch HEAD',
      'git bundle create a HEAD',
      'tail -f a',
      'git blame --contents=a b',
      'git rev-parse --git-path a; npm test',
      'echo ${x:=$(npm test)}',
      'echo ${x:-a}',
      '[ -f a -o -f b ]',
      '[[ -f a ]]',
      'true; npm test',
      '! npm test',
      '{ npm test; }',
      '(npm test)',
      'git diff $(grep -o -e --output=a b)',
      'git diff $(grep -E x b)',
      "x='a[$(npm test)]'; echo \"$\\\r\n[x]\"",
      "x='a[$(npm test)]'; echo \"$\\\n[x]\"",
    ];
    assert.deepStrictEqual(looks.filter((command) => !onlyLooks(command)), []);
    assert.deepStrictEqual(changes.filter(onlyLooks), []);
  });

  it('answers for every tool, before the rules of the skill can', async () => {
    const answer = async (tool_name: string, tool_input: any = {}) =>
      (await beforeTool({ tool_name, tool_input })).hookSpecificOutput.permissionDecision;
    assert.strictEqual(await answer('Bash', { command: 'git diff HEAD' }), 'allow');
    assert.strictEqual(await answer('Read'), 'allow');
    assert.strictEqual(await answer('mcp__x__get_rules_for_diff'), 'allow');
    assert.strictEqual(await answer('Bash', { command: 'git diff --output=a HEAD' }), 'deny');
    assert.strictEqual(await answer('Bash'), 'deny');
    assert.strictEqual(await answer('Write'), 'deny');
    assert.strictEqual(await answer('mcp__x__update_ai_readme'), 'deny');
  });
});
