/**
 * Runs every case in cases.mjs against the server built from each git ref.
 * One promptfoo provider per ref, one test per case. See README.md.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { cases } from './cases.mjs';
import { buildServer, cache, refs, writeTree } from './harness.mjs';

function readTree(root) {
  const files = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files[relative(root, full).replace(/\\/g, '/')] = readFileSync(full, 'utf-8');
  }
  return files;
}

/** Named by content: an edited case never reuses files of its older version. */
function writeProject({ files }) {
  const dir = join(cache, 'projects', createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 10));
  writeTree(dir, files);
  return dir;
}

function check({ files, grade }, reply, { providerResponse }) {
  const { workingDir, toolCalls = [] } = providerResponse.metadata;
  const reason = grade(files, readTree(workingDir), reply) || 'ok';
  const used = toolCalls.some((call) => call.name.startsWith('mcp__ai-readme-manager__'));
  return { pass: reason === 'ok', score: reason === 'ok' ? 1 : 0, reason: used ? reason : `${reason} (server never called)` };
}

const fileTools = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];

export default {
  description: 'AI_README prompts by git ref',
  prompts: ['{{task}}'],
  providers: refs().map(({ ref, sha }) => ({
    id: 'anthropic:claude-agent-sdk',
    label: `${ref} (${sha})`,
    config: {
      apiKeyRequired: false, // Uses the local Claude Code login.
      model: process.env.EVAL_MODEL ?? 'claude-sonnet-5-6',
      copy_working_dir: 'copy',
      tools: fileTools,
      custom_allowed_tools: [...fileTools, 'mcp__ai-readme-manager'],
      permission_mode: 'acceptEdits',
      persist_session: false,
      max_budget_usd: 1,
      mcp: { servers: [{ name: 'ai-readme-manager', command: process.execPath, args: [buildServer(sha)] }] },
    },
  })),
  tests: Object.entries(cases).map(([name, test]) => ({
    description: name,
    vars: { case: name, task: test.prompt },
    options: { working_dir: writeProject(test) },
    assert: [{ type: 'javascript', value: (reply, context) => check(test, reply, context) }],
  })),
};
