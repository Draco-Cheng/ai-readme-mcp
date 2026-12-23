/**
 * Command-line entry: `ai-readme-mcp <command>`. With no command the package
 * runs as an MCP server; see index.ts.
 *
 * Only deterministic checks run here, no LLM call, so the result is the same
 * on every run and a CI job can fail a pull request on it. Judging a diff
 * against the rules (the check workflow) stays in the agent.
 */

import { parseArgs } from 'node:util';
import { join, relative, resolve } from 'path';
import { printable } from './core/printable.js';
import { validateAIReadmes } from './tools/validate.js';
import type { ValidationIssue, ValidationResult } from './types/index.js';

export const CLI_COMMANDS = ['validate', 'help', '--help', '-h', '--version', '-v'];

const HELP = `Usage: ai-readme-mcp [command]

With no command, runs the MCP server over stdio.

Commands:
  validate [projectRoot]   Validate every AI_README.md in the project (default: .)
      --strict             Also fail on warnings (stale references, over budget)
      --json               Print the full result as JSON
      --exclude <glob>     Skip a glob; repeatable. Replaces the default excludes
  help                     Show this help
  --version                Print the version

Exit codes: 0 passed, 1 issues at the failing level, 2 could not run.
In GitHub Actions, issues are also printed as file annotations.`;

/** Escape a value for a GitHub Actions workflow command. */
function ghEscape(value: string, property = false): string {
  let out = value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  if (property) out = out.replace(/:/g, '%3A').replace(/,/g, '%2C');
  return out;
}

function formatIssue(file: string, issue: ValidationIssue): string {
  const where = issue.line ? `${file}:${issue.line}` : file;
  return printable(`${where}  ${issue.type}  ${issue.rule}  ${issue.message}`);
}

function annotation(file: string, issue: ValidationIssue): string | null {
  if (issue.type === 'info') return null;
  const props = [`file=${ghEscape(file, true)}`];
  if (issue.line) props.push(`line=${issue.line}`);
  props.push(`title=${ghEscape(`AI_README ${issue.rule}`, true)}`);
  const text = issue.suggestion ? `${issue.message}. ${issue.suggestion}` : issue.message;
  return `::${issue.type} ${props.join(',')}::${ghEscape(text)}`;
}

export interface CliIo {
  out: (line: string) => void;
  err: (line: string) => void;
  cwd: string;
  env: Record<string, string | undefined>;
  version: string;
}

async function runValidate(args: string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      strict: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      exclude: { type: 'string', multiple: true },
    },
  });
  if (positionals.length > 1) {
    io.err('validate takes at most one projectRoot');
    return 2;
  }
  const projectRoot = resolve(io.cwd, positionals[0] ?? '.');

  const result = await validateAIReadmes({
    projectRoot,
    ...(values.exclude ? { excludePatterns: values.exclude } : {}),
  });
  if (!result.success || !('results' in result)) {
    io.err(printable(result.message));
    return 2;
  }

  const results = result.results as ValidationResult[];
  const failing = (issue: ValidationIssue) =>
    issue.type === 'error' || (values.strict && issue.type === 'warning');
  const failed = results.some((r) => r.issues.some(failing));

  if (values.json) {
    // JSON already escapes line breaks. `##[` only occurs inside strings, so this parses back the same.
    io.out(JSON.stringify({ ...result, passed: !failed, strict: values.strict }, null, 2).replace(/##\[/g, '##\\u005b'));
    return failed ? 1 : 0;
  }

  // Paths relative to cwd: what a terminal links and GitHub annotations expect
  // (the job runs from the repo root, which projectRoot may sit below).
  const display = (filePath: string) => relative(io.cwd, join(projectRoot, filePath)).replace(/\\/g, '/');
  const inActions = io.env.GITHUB_ACTIONS === 'true';
  const counts = { error: 0, warning: 0, info: 0 };

  for (const r of results) {
    const file = display(r.filePath);
    for (const issue of r.issues) {
      counts[issue.type]++;
      if (issue.type === 'info') continue;
      io.out(formatIssue(file, issue));
      if (inActions) {
        const line = annotation(file, issue);
        if (line) io.out(line);
      }
    }
  }

  const summary =
    `${results.length} AI_README file(s): ${counts.error} error(s), ${counts.warning} warning(s)` +
    (values.strict ? ' (strict)' : '');
  io.out(results.some((r) => r.issues.some((i) => i.type !== 'info')) ? `\n${summary}` : summary);
  if (result.summary?.heaviestContext) io.out(printable(result.summary.heaviestContext));
  io.out(failed ? 'FAILED' : 'passed');
  return failed ? 1 : 0;
}

/** Run a CLI command. Returns the process exit code. */
export async function runCli(args: string[], io: CliIo): Promise<number> {
  const [command, ...rest] = args;
  try {
    switch (command) {
      case 'validate':
        return await runValidate(rest, io);
      case 'help':
      case '--help':
      case '-h':
        io.out(HELP);
        return 0;
      case '--version':
      case '-v':
        io.out(io.version);
        return 0;
      default:
        io.err(`Unknown command: ${command}\n\n${HELP}`);
        return 2;
    }
  } catch (error) {
    io.err(printable(error instanceof Error ? error.message : String(error)));
    return 2;
  }
}
