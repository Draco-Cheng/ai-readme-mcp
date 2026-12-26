/**
 * Runs `/ai-readme:check branch` on every case in cases.mjs, once per git ref.
 * The plugin and its server both come from that ref. See ../README.md.
 */
import { buildServer, exportPlugin, refs } from '../harness.mjs';
import { cases } from './cases.mjs';
import { findRule, gradeOthers, gradeQuiet, gradeReported } from './grade.mjs';
import { beforeTool, gitEnv } from './permissions.mjs';
import { buildProject } from './project.mjs';

// The name an installed plugin gives it: the skill pre-approves its tools by this name.
const server = 'plugin_ai-readme_ai-readme-manager';

const verdict = (metric, grade) => ({
  type: 'javascript',
  metric,
  value: (report, { providerResponse }) => {
    const { pass, note } = grade(report, providerResponse.metadata);
    return { pass, score: pass ? 1 : 0, reason: `${metric}: ${note}` };
  },
});

function test([name, { report = {}, quiet = {} }]) {
  const dir = buildProject(name);
  const expected = Object.entries(report).map(([label, { rule, as }]) => [label, findRule(dir, rule), as]);
  const traps = Object.entries(quiet).map(([label, { rule }]) => [label, findRule(dir, rule)]);
  const known = [...expected, ...traps].map(([, rule]) => rule);
  const stale = expected.filter(([, , as]) => as === 'stale').map(([, rule]) => rule);
  return {
    description: name,
    vars: { case: name, task: '/ai-readme:check branch' }, // As a prompt it would be read as a file path.
    options: { working_dir: dir },
    assert: [
      ...expected.map(([label, rule, as]) =>
        verdict(`report ${name}: ${label}`, (text, metadata) => gradeReported(text, rule, as, metadata))
      ),
      ...traps.map(([label, rule]) => verdict(`quiet ${name}: ${label}`, (text) => gradeQuiet(text, rule))),
      verdict(`quiet ${name}: anything else`, (text) => gradeOthers(text, known, stale)),
    ],
  };
}

export default {
  description: 'check skill by git ref',
  prompts: ['{{task}}'],
  providers: refs().map(({ ref, sha }) => ({
    id: 'anthropic:claude-agent-sdk',
    label: `${ref} (${sha})`,
    config: {
      apiKeyRequired: false, // Uses the local Claude Code login.
      model: process.env.EVAL_MODEL ?? 'claude-sonnet-5-6',
      copy_working_dir: 'copy',
      setting_sources: ['project'], // CLAUDE.md is in the context, as in a real session.
      plugins: [{ type: 'local', path: exportPlugin(sha) }],
      tools: ['Read', 'Glob', 'Grep', 'Bash', 'Skill'],
      custom_allowed_tools: [],
      hooks: { PreToolUse: [{ hooks: [beforeTool] }] },
      env: gitEnv,
      persist_session: false,
      max_budget_usd: 1,
      mcp: { servers: [{ name: server, command: process.execPath, args: [buildServer(sha)] }] },
    },
  })),
  tests: Object.entries(cases).map(test),
  extensions: ['file://summary.mjs:afterAll'],
};
