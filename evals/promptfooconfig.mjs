/**
 * Runs every case in cases.mjs against the server built from each git ref.
 * One promptfoo provider per ref, one test per case. See README.md.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
// Ignored by git, and inside the repo so a built server finds its packages.
const cache = join(repo, 'node_modules', '.cache', 'prompt-evals');
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf-8' }).trim();

function writeTree(root, files) {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
}

function readTree(root) {
  const files = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    files[relative(root, full).replace(/\\/g, '/')] = readFileSync(full, 'utf-8');
  }
  return files;
}

function buildServer(sha) {
  const dir = join(cache, 'servers', sha);
  const entry = join(dir, 'dist', 'index.js');
  if (existsSync(entry)) return entry;
  const paths = git('ls-tree', '-r', '--name-only', sha, 'src', 'package.json', 'tsconfig.json', 'tsup.config.ts').split('\n');
  writeTree(dir, Object.fromEntries(paths.map((p) => [p, execFileSync('git', ['show', `${sha}:${p}`], { cwd: repo })])));
  execFileSync(process.execPath, [join(repo, 'node_modules', 'tsup', 'dist', 'cli-default.js')], { cwd: dir, stdio: 'pipe' });
  return entry;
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
  providers: (process.env.EVAL_REFS ?? 'main,HEAD').split(',').map((ref) => {
    const sha = git('rev-parse', '--short=10', `${ref}^{commit}`);
    return {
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
    };
  }),
  tests: Object.entries(cases).map(([name, test]) => ({
    description: name,
    vars: { case: name, task: test.prompt },
    options: { working_dir: writeProject(test) },
    assert: [{ type: 'javascript', value: (reply, context) => check(test, reply, context) }],
  })),
};
