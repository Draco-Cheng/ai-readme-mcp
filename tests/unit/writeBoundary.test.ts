/**
 * Write tools (update, compress, init) must not be a general file-write
 * primitive: only files named AI_README.md inside projectRoot, after following
 * symlinks. awesome-copilot rejected 1.12.4 because a caller-supplied path
 * could write anywhere.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert';
import { existsSync, symlinkSync } from 'fs';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import { join } from 'path';
import { resolveReadmeForWrite } from '../../src/core/paths.js';
import { updateAIReadme } from '../../src/tools/update.js';
import { compressAIReadme } from '../../src/tools/compress.js';

const BASE = join(process.cwd(), 'tests', 'temp-write-boundary');
const ROOT = join(BASE, 'project');
const OUTSIDE = join(BASE, 'outside');

/** Symlinks may need privileges on Windows; skip those cases when unavailable. */
function tryLink(target: string, link: string, type: 'file' | 'junction'): boolean {
  try {
    symlinkSync(target, link, type);
    return true;
  } catch {
    return false;
  }
}

describe('write boundary for AI_README tools', () => {
  before(async () => {
    await rm(BASE, { recursive: true, force: true });
    await mkdir(join(ROOT, 'pkg'), { recursive: true });
    await mkdir(OUTSIDE, { recursive: true });
    await writeFile(join(ROOT, 'AI_README.md'), '# Root\n');
    await writeFile(join(ROOT, 'pkg', 'AI_README.md'), '# Pkg\n');
    await writeFile(join(ROOT, 'notes.md'), 'keep\n');
    await writeFile(join(OUTSIDE, 'AI_README.md'), 'outside\n');
  });

  after(async () => {
    await rm(BASE, { recursive: true, force: true });
  });

  it('allows AI_README.md inside projectRoot, relative or absolute, any case', () => {
    assert.strictEqual(resolveReadmeForWrite(ROOT, 'pkg/AI_README.md'), join(ROOT, 'pkg', 'AI_README.md'));
    assert.strictEqual(resolveReadmeForWrite(ROOT, join(ROOT, 'AI_README.md')), join(ROOT, 'AI_README.md'));
    assert.ok(resolveReadmeForWrite(ROOT, 'pkg/ai_readme.md'));
    assert.ok(resolveReadmeForWrite(ROOT, 'new-dir/AI_README.md'), 'a not-yet-existing README is fine');
  });

  it('refuses any other filename', () => {
    for (const p of ['notes.md', 'README.md', 'pkg/index.ts', 'AI_README.md.bak', join(ROOT, '.bashrc')]) {
      assert.throws(() => resolveReadmeForWrite(ROOT, p), /only files named AI_README\.md/, p);
    }
  });

  it('refuses paths outside projectRoot', () => {
    for (const p of ['../outside/AI_README.md', join(OUTSIDE, 'AI_README.md'), 'pkg/../../outside/AI_README.md']) {
      assert.throws(() => resolveReadmeForWrite(ROOT, p), /outside projectRoot/, p);
    }
  });

  it('refuses a missing projectRoot', () => {
    assert.throws(() => resolveReadmeForWrite(join(BASE, 'nope'), 'AI_README.md'), /not an existing directory/);
  });

  it('refuses a symlinked directory that leads outside', (t) => {
    if (!tryLink(OUTSIDE, join(ROOT, 'linked'), 'junction')) return t.skip('cannot create junction');
    assert.throws(() => resolveReadmeForWrite(ROOT, 'linked/AI_README.md'), /symlink/);
  });

  it('refuses a symlinked AI_README.md that points outside', async (t) => {
    await mkdir(join(ROOT, 'sym'), { recursive: true });
    if (!tryLink(join(OUTSIDE, 'AI_README.md'), join(ROOT, 'sym', 'AI_README.md'), 'file')) {
      return t.skip('cannot create file symlink');
    }
    assert.throws(() => resolveReadmeForWrite(ROOT, 'sym/AI_README.md'), /symlink/);
  });

  it('refuses a dangling symlink named AI_README.md', async (t) => {
    await mkdir(join(ROOT, 'dangling'), { recursive: true });
    if (!tryLink(join(OUTSIDE, 'missing', 'AI_README.md'), join(ROOT, 'dangling', 'AI_README.md'), 'file')) {
      return t.skip('cannot create file symlink');
    }
    assert.throws(() => resolveReadmeForWrite(ROOT, 'dangling/AI_README.md'), /symlink/);
  });

  it('update_ai_readme refuses and writes nothing outside the boundary', async () => {
    const outside = await updateAIReadme({
      projectRoot: ROOT,
      readmePath: '../outside/AI_README.md',
      operations: [{ type: 'append', content: '- pwned' }],
    });
    assert.strictEqual(outside.success, false);
    assert.strictEqual(await readFile(join(OUTSIDE, 'AI_README.md'), 'utf-8'), 'outside\n');

    const otherFile = await updateAIReadme({
      projectRoot: ROOT,
      readmePath: 'notes.md',
      operations: [{ type: 'append', content: '- pwned' }],
    });
    assert.strictEqual(otherFile.success, false);
    assert.strictEqual(await readFile(join(ROOT, 'notes.md'), 'utf-8'), 'keep\n');

    const ok = await updateAIReadme({
      projectRoot: ROOT,
      readmePath: 'pkg/AI_README.md',
      operations: [{ type: 'append', content: '- allowed' }],
    });
    assert.strictEqual(ok.success, true, JSON.stringify(ok));
  });

  it('compress_ai_readme refuses outside the boundary', async () => {
    const result = await compressAIReadme({ projectRoot: ROOT, readmePath: join(OUTSIDE, 'AI_README.md') });
    assert.strictEqual(result.success, false);
    assert.ok(existsSync(join(OUTSIDE, 'AI_README.md')));
  });
});
