import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { mkdir, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { runCli, type CliIo } from '../../src/cli.js';
import { printable } from '../../src/core/printable.js';

const ROOT = join(process.cwd(), 'tests', 'temp-cli');

function io(env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const value: CliIo = {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    cwd: process.cwd(),
    env,
    version: '9.9.9',
  };
  return { value, out, err };
}

describe('CLI', () => {
  before(async () => {
    await rm(ROOT, { recursive: true, force: true });
    await mkdir(join(ROOT, 'clean', 'pkg'), { recursive: true });
    await writeFile(join(ROOT, 'clean', 'AI_README.md'), '# Clean\n\n## Conventions\n- use pnpm\n');
    await mkdir(join(ROOT, 'stale'), { recursive: true });
    await writeFile(join(ROOT, 'stale', 'AI_README.md'), '# Stale\n\n## Conventions\n- See `src/gone/file.ts`\n');
    await mkdir(join(ROOT, 'empty'), { recursive: true });
    await writeFile(join(ROOT, 'empty', 'AI_README.md'), '');
  });

  after(async () => {
    await rm(ROOT, { recursive: true, force: true });
  });

  it('passes a clean project with exit 0', async () => {
    const t = io();
    assert.strictEqual(await runCli(['validate', join(ROOT, 'clean')], t.value), 0);
    assert.match(t.out.join('\n'), /passed/);
  });

  it('a warning passes by default and fails with --strict', async () => {
    const loose = io();
    assert.strictEqual(await runCli(['validate', join(ROOT, 'stale')], loose.value), 0);
    assert.match(loose.out.join('\n'), /tests\/temp-cli\/stale\/AI_README\.md:4 {2}warning {2}stale-reference/);

    const strict = io();
    assert.strictEqual(await runCli(['validate', join(ROOT, 'stale'), '--strict'], strict.value), 1);
    assert.match(strict.out.join('\n'), /FAILED/);
  });

  it('an error fails without --strict', async () => {
    const t = io();
    assert.strictEqual(await runCli(['validate', join(ROOT, 'empty')], t.value), 1);
  });

  it('prints a heavy README chain without failing on it: no single file is at fault', async () => {
    const heavy = join(ROOT, 'heavy');
    await mkdir(join(heavy, 'pkg'), { recursive: true });
    await writeFile(join(heavy, '.aireadme.config.json'), '{ "tokenBudget": 10, "tokenLimits": { "good": 900, "warning": 900, "error": 900 } }');
    await writeFile(join(heavy, 'AI_README.md'), `# Root\n\n## Rules\n- ${'alpha beta gamma delta '.repeat(5)}\n`);
    await writeFile(join(heavy, 'pkg', 'AI_README.md'), '# Pkg\n\n## Rules\n- ships on friday\n');
    const t = io();
    assert.strictEqual(await runCli(['validate', heavy, '--strict'], t.value), 0, t.out.join('\n'));
    assert.match(t.out.join('\n'), /Heaviest context: an edit in pkg loads \d+ tokens of rules \(target 40\)/);
  });

  it('prints GitHub annotations only inside Actions', async () => {
    const plain = io();
    await runCli(['validate', join(ROOT, 'stale')], plain.value);
    assert.ok(!plain.out.some((l) => l.startsWith('::')));

    const actions = io({ GITHUB_ACTIONS: 'true' });
    await runCli(['validate', join(ROOT, 'stale')], actions.value);
    assert.ok(
      actions.out.some((l) => l.startsWith('::warning file=tests/temp-cli/stale/AI_README.md,line=4,')),
      actions.out.join('\n')
    );
  });

  it('text from the checked repo cannot become a workflow command', async (t) => {
    const evil = join(ROOT, 'evil');
    const heading = '## Rows\r::add-mask::a ##[add-mask]b (pages/form)';
    await mkdir(join(evil, 'pages', 'form'), { recursive: true });
    await mkdir(join(evil, 'pages', 'stock'), { recursive: true });
    await writeFile(join(evil, 'pages', 'form', 'AI_README.md'), '# Form\n\n## Rules\n- save drafts\n');
    await writeFile(join(evil, 'pages', 'stock', 'AI_README.md'), `# Stock\n\n${heading}\n- keep a stable key\n`);
    await writeFile(join(evil, '.aireadme.config.json'), 'x\n::add-mask::c\n');
    const logged: string[] = [];
    t.mock.method(console, 'error', (...args: unknown[]) => logged.push(args.map(String).join(' ')));

    const actions = io({ GITHUB_ACTIONS: 'true' });
    await runCli(['validate', evil], actions.value);
    assert.ok(actions.out.some((l) => l.includes('misplaced-section')), actions.out.join('\n'));
    assert.strictEqual(logged.length, 1, 'the broken config is reported');
    // As the runner reads it: `::` first on a line, or `##[` anywhere, is a command.
    const lines = [...actions.out, ...logged].join('\n').split(/\r\n|\r|\n/).map((l) => l.trim());
    const ours = lines.filter((l) => l.startsWith('::'));
    assert.ok(ours.length > 0 && ours.every((l) => l.startsWith('::warning file=')), ours.join('\n'));
    assert.deepStrictEqual(lines.filter((l) => !l.startsWith('::') && l.includes('##[')), []);

    const json = io({ GITHUB_ACTIONS: 'true' });
    await runCli(['validate', evil, '--json'], json.value);
    const raw = json.out.join('\n');
    assert.ok(!raw.includes('##['));
    assert.ok(JSON.stringify(JSON.parse(raw)).includes('##[add-mask]b'), 'the parsed value is unchanged');
  });

  it('a directory named like a command is inert too', () => {
    assert.strictEqual(printable('::error::x/AI_README.md:4  warning'), ': :error::x/AI_README.md:4  warning');
    assert.strictEqual(printable('src/a.ts:4  warning  plain text: kept'), 'src/a.ts:4  warning  plain text: kept');
  });

  it('--json prints parseable output with a passed flag', async () => {
    const t = io();
    assert.strictEqual(await runCli(['validate', join(ROOT, 'clean'), '--json'], t.value), 0);
    assert.strictEqual(JSON.parse(t.out.join('\n')).passed, true);
  });

  it('help, version and unknown commands', async () => {
    const help = io();
    assert.strictEqual(await runCli(['--help'], help.value), 0);
    assert.match(help.out[0]!, /Usage: ai-readme-mcp/);
    const version = io();
    assert.strictEqual(await runCli(['--version'], version.value), 0);
    assert.deepStrictEqual(version.out, ['9.9.9']);
    const unknown = io();
    assert.strictEqual(await runCli(['nope'], unknown.value), 2);
    const badFlag = io();
    assert.strictEqual(await runCli(['validate', '--nope'], badFlag.value), 2);
  });
});
