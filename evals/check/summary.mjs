/** Printed after a run: how often each rule went right per ref, then everything that was not plain ok. */
export function afterAll({ results }) {
  const refs = [...new Set(results.map(({ provider }) => provider.label))];
  const width = Math.max(...refs.map((ref) => ref.length)) + 2;
  const row = (name, cell) => console.log(`${name.padEnd(68)}${refs.map((ref) => cell(ref).padEnd(width)).join('')}`);
  const grades = results.flatMap(({ provider, gradingResult }) =>
    (gradingResult?.componentResults ?? []).map(({ pass, reason, assertion: { metric } }) => ({
      ref: provider.label,
      metric,
      pass,
      note: reason.slice(metric.length + 2),
    }))
  );
  const score = (keep, right = ({ pass }) => pass) => (ref) => {
    const mine = grades.filter((grade) => grade.ref === ref && keep(grade));
    return `${mine.filter(right).length}/${mine.length}`;
  };
  const toReport = ({ metric }) => metric.startsWith('report');

  console.log();
  row('', (ref) => ref);
  for (const metric of new Set(grades.map((grade) => grade.metric))) row(metric, score((grade) => grade.metric === metric));
  console.log();
  row('Reported what it should', score(toReport));
  row('  of these rules, given by get_rules_for_diff', score(toReport, ({ note }) => !note.endsWith('never listed')));
  row('Quiet where it should be', score((grade) => !toReport(grade)));
  row('Mean cost per run', (ref) => {
    const costs = results.filter(({ provider }) => provider.label === ref).map(({ cost }) => cost ?? 0);
    return `$${(costs.reduce((sum, cost) => sum + cost, 0) / costs.length).toFixed(2)}`;
  });

  const notes = new Map();
  for (const { ref, metric, note } of grades) {
    const line = `${ref} ${metric}: ${note}`;
    if (note !== 'ok') notes.set(line, (notes.get(line) ?? 0) + 1);
  }
  console.log();
  for (const [line, times] of [...notes].sort()) console.log(`${times}x ${line}`);
  for (const { provider, vars, gradingResult, response, error } of results) {
    const run = `${provider.label} ${vars.case}`;
    if (!gradingResult?.componentResults?.length) console.log(`NOT GRADED ${run}: ${error}`);
    // Not Claude's fault, and it changes what Claude looks at next: see permissions.mjs.
    for (const { tool_name, tool_input } of response?.metadata?.permissionDenials ?? []) {
      console.log(`REFUSED ${run}: ${tool_name} ${JSON.stringify(tool_input).slice(0, 400)}`);
    }
  }
}
