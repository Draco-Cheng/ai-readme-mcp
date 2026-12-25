import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { compressLine, ReadmeCompressor } from '../../src/core/compressor.js';
import { writeFile, mkdir, rm, readFile } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

// Per-file temp dir — see validator.test.ts: parallel files sharing one temp dir
// race on cleanup.
const TEST_DIR = join(process.cwd(), 'tests', 'temp-compressor');
const TEST_README = join(TEST_DIR, 'COMPRESS_TEST_README.md');

// ---------------------------------------------------------------------------
// compressLine unit tests
// ---------------------------------------------------------------------------

describe('compressLine', () => {
  it('returns null for already-concise lines', () => {
    assert.strictEqual(compressLine('Use Tailwind CSS.'), null);
    assert.strictEqual(compressLine('Run tests before push.'), null);
    assert.strictEqual(compressLine(''), null);
  });

  it('leaves code, paths, URLs, hyphenated words and quoted text alone', () => {
    for (const line of [
      '- Build with `just build`, never `make`',
      '- Call `utilize()` first',
      '- Double backticks: ``just `x` ``',
      '- See docs/just/setup.md',
      '- See https://example.com/really/simply',
      '- Load just-in-time',
      '- The label reads "Just now"',
    ]) {
      assert.strictEqual(compressLine(line), null, line);
    }
    // The prose around them is still compressed. Spacing inside them stays.
    assert.strictEqual(
      compressLine('- You should really run `just  build` in apps/just/')?.compressed,
      '- run `just  build` in apps/just/'
    );
  });

  it('keeps a word that changes what the rule says', () => {
    for (const line of [
      '- Check the role on the server, not just in the form',
      '- Check both, NOT **just** the first',
      "- Don't just retry: log it",
      '- Validate the whole form rather than just one field',
      '- Never simply cast',
      '- Make sure the server is running',
      '- In addition to lint, run the tests',
      '- Retry however long it takes',
    ]) {
      assert.strictEqual(compressLine(line), null, line);
    }
    assert.strictEqual(compressLine('- It just works, not just here')?.compressed, '- It works, not just here');
  });

  it('a very long line takes linear time', () => {
    const size = 60_000;
    const start = Date.now();
    for (const text of [
      'a'.repeat(size),
      'a/'.repeat(size / 2),
      '`'.repeat(size),
      Array.from({ length: 340 }, (_, i) => '`'.repeat(i + 1)).join(' '),
      '"'.repeat(size + 1),
      '“'.repeat(size),
      'just '.repeat(size / 5),
      `not${' '.repeat(size)}just`,
    ]) {
      compressLine(`- ${text}`);
    }
    // validate runs this on every README of a pull request, in CI.
    assert.ok(Date.now() - start < 3000, `${Date.now() - start} ms`);
  });

  it('shortens "in order to" → "to"', () => {
    const result = compressLine('Call the API in order to fetch data.');
    assert.ok(result, 'should return a result');
    assert.ok(result!.compressed.includes('to fetch'), `got: ${result!.compressed}`);
    assert.ok(!result!.compressed.includes('in order to'));
  });

  it('shortens "make sure to" → "ensure"', () => {
    const result = compressLine('Make sure to run tests before merging.');
    assert.ok(result);
    assert.ok(result!.compressed.toLowerCase().includes('ensure'));
  });

  it('shortens "utilize" → "use"', () => {
    const result = compressLine('Utilize the helper functions from utils/.');
    assert.ok(result);
    assert.ok(result!.compressed.includes('use'));
    assert.ok(!result!.compressed.includes('utilize'));
  });

  it('removes "you should"', () => {
    const result = compressLine('You should always add types to exports.');
    assert.ok(result);
    assert.ok(!result!.compressed.toLowerCase().includes('you should'));
  });

  it('removes "basically"', () => {
    const result = compressLine('This is basically a wrapper around fetch.');
    assert.ok(result);
    assert.ok(!result!.compressed.includes('basically'));
  });

  it('removes "furthermore"', () => {
    const result = compressLine('Furthermore, all exports must be named.');
    assert.ok(result);
    assert.ok(!result!.compressed.toLowerCase().includes('furthermore'));
  });

  it('handles multiple patterns in one line', () => {
    const result = compressLine('You should basically utilize ESM imports in order to stay consistent.');
    assert.ok(result);
    assert.ok(!result!.compressed.toLowerCase().includes('you should'));
    assert.ok(!result!.compressed.includes('basically'));
    assert.ok(!result!.compressed.includes('utilize'));
    assert.ok(!result!.compressed.includes('in order to'));
  });

  it('preserves heading lines unchanged', () => {
    // compressLine itself doesn't skip headings — the compressor loop does.
    // A heading with no filler should return null.
    assert.strictEqual(compressLine('## Architecture'), null);
  });

  it('preserves indentation of compressed line', () => {
    const result = compressLine('  - You should utilize TypeScript throughout.');
    assert.ok(result);
    assert.ok(result!.compressed.startsWith('  '), `expected leading spaces, got: "${result!.compressed}"`);
  });
});

// ---------------------------------------------------------------------------
// ReadmeCompressor integration tests (file-based)
// ---------------------------------------------------------------------------

describe('ReadmeCompressor', () => {
  before(async () => {
    if (!existsSync(TEST_DIR)) {
      await mkdir(TEST_DIR, { recursive: true });
    }
  });

  after(async () => {
    if (existsSync(TEST_README)) {
      await rm(TEST_README);
    }
  });

  it('throws for non-existent file', async () => {
    const compressor = new ReadmeCompressor();
    await assert.rejects(
      () => compressor.compress(join(TEST_DIR, 'nonexistent.md')),
      /File not found/
    );
  });

  it('returns no changes for already-concise content', async () => {
    const content = `# Project\n\nNode.js MCP server. Use ESM imports.\n\n## Cross-directory dependencies\n\nNone.\n`;
    await writeFile(TEST_README, content, 'utf-8');

    const compressor = new ReadmeCompressor();
    const result = await compressor.compress(TEST_README, true); // dryRun
    assert.strictEqual(result.changes.length, 0);
    assert.strictEqual(result.written, false);
  });

  it('compresses filler language and reports token reduction', async () => {
    const content = [
      '# Project',
      '',
      'You should always make sure to utilize the helper utilities in order to stay consistent.',
      'Basically, this is just a wrapper around the fetch API.',
      'Furthermore, you should remember to add types to all exports.',
      '',
      '## Cross-directory dependencies',
      '',
      'None.',
    ].join('\n');
    await writeFile(TEST_README, content, 'utf-8');

    const compressor = new ReadmeCompressor();
    const result = await compressor.compress(TEST_README, true); // dryRun — don't write

    assert.ok(result.changes.length >= 2, `expected ≥2 changes, got ${result.changes.length}`);
    assert.ok(result.tokensAfter < result.tokensBefore, 'tokens should decrease');
    assert.ok(result.reductionPercent > 0);
    assert.strictEqual(result.written, false);
  });

  it('does not modify code blocks', async () => {
    for (const fence of ['```', '~~~']) {
      const codeBlock = `${fence}typescript\n// you should utilize this pattern\nconst x = utilize(foo);\n${fence}`;
      const content = `# Project\n\n${codeBlock}\n\nUse ESM imports.\n`;
      await writeFile(TEST_README, content, 'utf-8');

      const compressor = new ReadmeCompressor();
      const result = await compressor.compress(TEST_README, true);

      // Code block lines must be unchanged
      assert.strictEqual(result.compressedContent, content);
    }
  });

  it('writes file when dryRun is false and changes exist', async () => {
    const content = `# Project\n\nYou should basically utilize ESM imports.\n`;
    await writeFile(TEST_README, content, 'utf-8');

    const compressor = new ReadmeCompressor();
    const result = await compressor.compress(TEST_README, false);

    assert.strictEqual(result.written, true);
    assert.ok(result.changes.length > 0);
    // Compressed content must differ from original
    assert.notStrictEqual(result.compressedContent, result.originalContent);
  });

  it('a CRLF file stays CRLF', async () => {
    await writeFile(TEST_README, '# Project\r\n\r\n- You should utilize ESM\r\n- keep\r\n', 'utf-8');

    const result = await new ReadmeCompressor().compress(TEST_README, false);

    assert.strictEqual(result.written, true);
    assert.strictEqual(await readFile(TEST_README, 'utf-8'), '# Project\r\n\r\n- use ESM\r\n- keep\r\n');
  });
});
