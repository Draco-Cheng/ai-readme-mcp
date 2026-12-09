/**
 * Relative README paths resolve against projectRoot, never the process cwd.
 * The test process runs from the repo root, so the fixture project below is a
 * projectRoot that differs from cwd -- the case that used to read (or write)
 * the wrong file.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { existsSync } from 'fs';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { validateAIReadmes } from '../../src/tools/validate.js';
import { updateAIReadme } from '../../src/tools/update.js';
import { compressAIReadme } from '../../src/tools/compress.js';

const ROOT = join(process.cwd(), 'tests', 'temp-project-root-paths');
const README = '# Pkg\n\n## Conventions\n- use pnpm, never npm\n';

describe('tools resolve README paths against projectRoot', () => {
  before(async () => {
    await rm(ROOT, { recursive: true, force: true });
    await mkdir(join(ROOT, 'pkg'), { recursive: true });
    await writeFile(join(ROOT, 'pkg', 'AI_README.md'), README);
  });

  after(async () => {
    await rm(ROOT, { recursive: true, force: true });
  });

  it('validate_ai_readmes reads the file under projectRoot and reports its relative path', async () => {
    const result = await validateAIReadmes({ projectRoot: ROOT });
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, /File not found/);
    assert.match(text, /pkg\/AI_README\.md/);
  });

  it('update_ai_readme writes the file under projectRoot, not under cwd', async () => {
    const result = await updateAIReadme({
      projectRoot: ROOT,
      readmePath: 'pkg/AI_README.md',
      operations: [{ type: 'append', content: '- lockfile is committed' }],
    });
    assert.strictEqual(result.success, true, JSON.stringify(result));
    assert.match(await readFile(join(ROOT, 'pkg', 'AI_README.md'), 'utf-8'), /lockfile is committed/);
    assert.ok(!existsSync(join(process.cwd(), 'pkg')), 'nothing written relative to cwd');
  });

  it('compress_ai_readme reads the file under projectRoot', async () => {
    const result = await compressAIReadme({ projectRoot: ROOT, readmePath: 'pkg/AI_README.md', dryRun: true });
    assert.strictEqual(result.success, true, JSON.stringify(result));
    assert.ok((result as { tokensBefore?: number }).tokensBefore! > 0, 'read the real file');
  });
});
