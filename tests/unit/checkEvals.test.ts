import { describe, it } from 'node:test';
import assert from 'node:assert';
import { cases } from '../../evals/check/cases.mjs';
import { findRule, gradeOthers, gradeQuiet, gradeReported } from '../../evals/check/grade.mjs';
import { onlyLooks } from '../../evals/check/permissions.mjs';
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
    ];
    assert.deepStrictEqual(looks.filter((command) => !onlyLooks(command)), []);
    assert.deepStrictEqual(changes.filter(onlyLooks), []);
  });
});
