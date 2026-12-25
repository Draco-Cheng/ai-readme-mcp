import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert';
import { ReadmeUpdater, type UpdateOperation } from '../../src/core/updater.js';
import { updateAIReadme } from '../../src/tools/update.js';
import { writeFile, mkdir, rm, readFile } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

// Per-file temp dir — see validator.test.ts: parallel files sharing one temp dir
// race on cleanup.
const TEST_DIR = join(process.cwd(), 'tests', 'temp-updater');
const TEST_README = join(TEST_DIR, 'TEST_README.md');

const SAMPLE_README = `# Test Project

## Architecture

This is the architecture section.

## Coding Conventions

### File Organization
- Components in src/components/
- Utils in src/utils/

### Naming
- PascalCase for components

## Testing

Run tests with npm test.
`;

describe('ReadmeUpdater', () => {
  let updater: ReadmeUpdater;

  before(async () => {
    // Create test directory
    if (!existsSync(TEST_DIR)) {
      await mkdir(TEST_DIR, { recursive: true });
    }
  });

  after(async () => {
    // Clean up test directory
    if (existsSync(TEST_DIR)) {
      await rm(TEST_DIR, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    // Reset updater and test file before each test
    updater = new ReadmeUpdater();
    await writeFile(TEST_README, SAMPLE_README, 'utf-8');
  });

  describe('constructor', () => {
    it('should create updater', () => {
      const newUpdater = new ReadmeUpdater();
      assert.ok(newUpdater, 'Updater should be created');
    });
  });

  describe('update() - append operation', () => {
    it('should append content to the end of file', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'append',
          content: '## Performance\n\n- Use memoization',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      assert.strictEqual(result.changes.length, 1, 'Should have 1 change');
      assert.strictEqual(result.changes[0].operation, 'append');

      const content = await readFile(TEST_README, 'utf-8');
      assert.ok(content.includes('## Performance'), 'Should include new section');
      assert.ok(content.includes('Use memoization'), 'Should include new content');
    });
  });

  describe('update() - prepend operation', () => {
    it('should prepend content to the beginning of file', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'prepend',
          content: '> This is a prepended note',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      const content = await readFile(TEST_README, 'utf-8');
      assert.ok(
        content.startsWith('> This is a prepended note'),
        'Should start with prepended content'
      );
    });
  });

  describe('update() - replace operation', () => {
    it('should replace specific text', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'replace',
          searchText: 'Run tests with npm test.',
          content: 'Run tests with: `npm test` or `npm run test:watch`',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      const content = await readFile(TEST_README, 'utf-8');
      assert.ok(
        content.includes('npm run test:watch'),
        'Should include replaced content'
      );
      assert.ok(
        !content.includes('Run tests with npm test.'),
        'Should not include old content'
      );
    });

    it('should fail if search text not found', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'replace',
          searchText: 'This text does not exist',
          content: 'New content',
        },
      ]);

      assert.strictEqual(result.success, false, 'Update should fail');
      assert.ok(
        result.error?.includes('Text not found'),
        'Error should mention text not found'
      );
    });

    it('should show the closest matching lines when searchText is a near-miss', async () => {
      // One word off from the real line ("Run tests with npm test." in the fixture) —
      // this is the common case: an LLM re-typing remembered content instead of
      // copying it exactly.
      const result = await updater.update(TEST_README, [
        {
          type: 'replace',
          searchText: 'Run tests using npm test.',
          content: 'New content',
        },
      ]);

      assert.strictEqual(result.success, false, 'Update should fail');
      assert.ok(
        result.error?.includes('Closest match in the file'),
        'Error should surface the closest match'
      );
      assert.ok(
        result.error?.includes('Run tests with npm test.'),
        'Closest match should show the actual line'
      );
    });

    it('should omit the hint when nothing in the file is close enough', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'replace',
          searchText: 'Completely unrelated multi word content string here',
          content: 'New content',
        },
      ]);

      assert.strictEqual(result.success, false, 'Update should fail');
      assert.ok(
        !result.error?.includes('Closest match in the file'),
        'Should not show a misleading low-similarity match'
      );
    });
  });

  describe('update() - replace writes content exactly as given', () => {
    // String.replace reads each of these as a pattern when the new text is a plain string.
    for (const content of ['- Shown as `NT$` in the cart', '- costs $$5', '- $& stays', "- a shell $' quote"]) {
      it(content, async () => {
        // Trailing spaces in the file send the match through the whole-line fallback.
        for (const beta of ['- beta', '- beta   ']) {
          await writeFile(TEST_README, `# T\n\n- alpha\n${beta}\n- gamma\n- delta\n`);
          const result = await updater.update(TEST_README, [
            { type: 'replace', searchText: '- beta\n- gamma', content },
          ]);
          assert.strictEqual(result.success, true, result.error);
          assert.strictEqual(await readFile(TEST_README, 'utf-8'), `# T\n\n- alpha\n${content}\n- delta\n`);
        }
      });
    }

    it('says so when content is the text it would replace', async () => {
      const result = await updater.update(TEST_README, [
        { type: 'replace', searchText: 'Run tests with npm test.', content: 'Run tests with npm test.' },
      ]);
      assert.match(result.error ?? '', /Nothing to change/);
    });
  });

  describe('update() - replace when searchText occurs more than once', () => {
    const TWICE = '# T\n\n## A\n- use pnpm workspaces\n\n## B\n- use pnpm\n- last\n';

    it('changes nothing and names each place', async () => {
      await writeFile(TEST_README, TWICE);
      const result = await updater.update(TEST_README, [
        { type: 'append', content: '- more' },
        { type: 'replace', searchText: '- use pnpm', content: '- use bun' },
      ]);
      assert.strictEqual(result.success, false);
      assert.match(result.error ?? '', /occurs 2 times/);
      assert.match(result.error ?? '', /line 4: - use pnpm workspaces\n\s*line 7: - use pnpm\n/);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), TWICE);
    });

    it('counts whole lines that differ only in trailing spaces', async () => {
      const doc = '# T\n\n## A\n- x  \n- y\n\n## B\n- x \n- y\n';
      await writeFile(TEST_README, doc);
      const result = await updater.update(TEST_README, [{ type: 'replace', searchText: '- x\n- y', content: '- z' }]);
      assert.match(result.error ?? '', /occurs 2 times/);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), doc);
    });

    it('takes the one a neighbouring line or the section singles out', async () => {
      const after = TWICE.replace('- use pnpm\n', '- use bun\n');
      const operations: UpdateOperation[] = [
        { type: 'replace', searchText: '- use pnpm\n- last', content: '- use bun\n- last' },
        { type: 'replace', section: '## B', searchText: '- use pnpm', content: '- use bun' },
      ];
      for (const operation of operations) {
        await writeFile(TEST_README, TWICE);
        const result = await updater.update(TEST_README, [operation]);
        assert.strictEqual(result.success, true, result.error);
        assert.strictEqual(await readFile(TEST_README, 'utf-8'), after);
      }
    });

    it('a section does not hide the only match', async () => {
      await writeFile(TEST_README, TWICE);
      const result = await updater.update(TEST_README, [
        { type: 'replace', section: '## A', searchText: '- last', content: '- end' },
      ]);
      assert.strictEqual(result.success, true, result.error);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), TWICE.replace('- last', '- end'));
    });
  });

  describe('update() - line endings', () => {
    const DOC = '# T\n\n## A\n- one\n- two\n- three\n\n## B\n- b\n';
    const crlf = (text: string) => text.replace(/\n/g, '\r\n');
    const operations: Record<string, UpdateOperation> = {
      append: { type: 'append', content: '- x\n- y' },
      prepend: { type: 'prepend', content: '- x\n- y' },
      'insert-after': { type: 'insert-after', section: '## A', content: '- x\n- y' },
      'insert-before': { type: 'insert-before', section: '## B', content: '- x\n- y' },
      replace: { type: 'replace', searchText: '- two', content: '- x\n- y' },
      'replace across a line break, from mid-line': { type: 'replace', searchText: 'one\n- t', content: 'x\n- y' },
      'replace a section': { type: 'replace', section: '## A', content: '## A\n- x\n- y' },
      rewrite: { type: 'rewrite', content: '# T\n- x\n- y' },
    };

    for (const [name, operation] of Object.entries(operations)) {
      it(`${name}: a CRLF file stays CRLF, an LF file stays LF`, async () => {
        await writeFile(TEST_README, DOC);
        const onLf = await updater.update(TEST_README, [operation]);
        assert.strictEqual(onLf.success, true, onLf.error);
        const expected = await readFile(TEST_README, 'utf-8');

        // The line endings the caller sends make no difference.
        const sentAsCrlf = {
          ...operation,
          content: crlf(operation.content),
          searchText: operation.searchText && crlf(operation.searchText),
        };
        for (const [start, sent, want] of [
          [DOC, sentAsCrlf, expected],
          [crlf(DOC), operation, crlf(expected)],
          [crlf(DOC), sentAsCrlf, crlf(expected)],
        ] as const) {
          await writeFile(TEST_README, start);
          const result = await updater.update(TEST_README, [sent]);
          assert.strictEqual(result.success, true, result.error);
          assert.strictEqual(await readFile(TEST_README, 'utf-8'), want);
        }
      });
    }

    it('a file with mixed endings gets the one most of its lines use', async () => {
      await writeFile(TEST_README, '# T\r\n\r\n- one\r\n- two\n- three\r\n');
      await updater.update(TEST_README, [{ type: 'append', content: '- four' }]);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), crlf('# T\n\n- one\n- two\n- three\n\n- four\n'));
    });
  });

  it('update_ai_readme names the line of a warning', async () => {
    await writeFile(join(TEST_DIR, 'AI_README.md'), '# T\n\n- keep\n');
    const result = await updateAIReadme({
      projectRoot: TEST_DIR,
      readmePath: 'AI_README.md',
      operations: [{ type: 'replace', searchText: '- keep', content: '- `a` `b` `c` `d` `e` `f`' }],
    });
    assert.match(result.validation?.warnings?.join('\n') ?? '', /exhaustive enumeration.*\(line 3\)/);
  });

  describe('update() - replace a whole section', () => {
    const DOC = [
      '# T', '', '## Keep', '```', '## Move', '```', '', '## Move', '- b', '```', '# a comment, not a heading', '```',
      '### Sub', '- c', '#42 is an issue, not a heading', '', '## Last', '- d', '',
    ].join('\n');
    const KEPT = '# T\n\n## Keep\n```\n## Move\n```\n\n';

    it('takes the heading, body and sub-headings, and nothing after them', async () => {
      await writeFile(TEST_README, DOC);
      const result = await updater.update(TEST_README, [
        { type: 'replace', section: '## Move', content: 'Move: see sub/AI_README.md' },
      ]);
      assert.strictEqual(result.success, true, result.error);
      assert.strictEqual(
        await readFile(TEST_README, 'utf-8'),
        `${KEPT}Move: see sub/AI_README.md\n\n## Last\n- d\n`
      );
    });

    it('empty content deletes it', async () => {
      await writeFile(TEST_README, DOC);
      await updater.update(TEST_README, [{ type: 'replace', section: '## Move', content: '' }]);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), `${KEPT}## Last\n- d\n`);
    });

    it('refuses what would delete more than one section, and leaves the file untouched', async () => {
      await writeFile(TEST_README, DOC);
      const refused: Array<[string | undefined, RegExp]> = [
        ['## Gone', /Section not found: ## Gone/],
        [undefined, /searchText, or section/],
        ['# T', /# T holds every section of the file/],
        ['- b', /Not a heading: - b/],
      ];
      for (const [section, error] of refused) {
        const result = await updater.update(TEST_README, [{ type: 'replace', section, content: 'x' }]);
        assert.match(result.error ?? '', error);
      }
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), DOC);
    });

    it('takes an H1 with no sections under it', async () => {
      await writeFile(TEST_README, '# T\n\n## A\n- a\n\n# Rule\nNo emoji\n');
      const result = await updater.update(TEST_README, [{ type: 'replace', section: '# Rule', content: '## Rule\n- No emoji' }]);
      assert.strictEqual(result.success, true, result.error);
      assert.strictEqual(await readFile(TEST_README, 'utf-8'), '# T\n\n## A\n- a\n\n## Rule\n- No emoji\n');
    });
  });

  describe('update() - insert-after operation', () => {
    it('should insert content after a section', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'insert-after',
          section: '## Coding Conventions',
          content: '### Code Style\n- Use TypeScript strict mode',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      const content = await readFile(TEST_README, 'utf-8');
      assert.ok(content.includes('### Code Style'), 'Should include new subsection');

      // Verify it's after "Coding Conventions" but before "Testing"
      const codingConvIndex = content.indexOf('## Coding Conventions');
      const codeStyleIndex = content.indexOf('### Code Style');
      const testingIndex = content.indexOf('## Testing');

      assert.ok(
        codeStyleIndex > codingConvIndex,
        'Code Style should be after Coding Conventions'
      );
      assert.ok(codeStyleIndex < testingIndex, 'Code Style should be before Testing');
    });

    it('should fail if section not found', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'insert-after',
          section: '## Nonexistent Section',
          content: 'New content',
        },
      ]);

      assert.strictEqual(result.success, false, 'Update should fail');
      assert.ok(
        result.error?.includes('Section not found'),
        'Error should mention section not found'
      );
    });
  });

  describe('update() - insert-before operation', () => {
    it('should insert content before a section', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'insert-before',
          section: '## Testing',
          content: '## Performance\n\n- Optimize bundle size',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      const content = await readFile(TEST_README, 'utf-8');

      // Verify it's before "Testing"
      const performanceIndex = content.indexOf('## Performance');
      const testingIndex = content.indexOf('## Testing');

      assert.ok(
        performanceIndex < testingIndex,
        'Performance should be before Testing'
      );
    });
  });

  describe('update() - multiple operations', () => {
    it('should apply multiple operations in sequence', async () => {
      const result = await updater.update(TEST_README, [
        {
          type: 'append',
          content: '## License\n\nMIT',
        },
        {
          type: 'replace',
          searchText: 'npm test',
          content: 'npm run test',
        },
      ]);

      assert.strictEqual(result.success, true, 'Update should succeed');
      assert.strictEqual(result.changes.length, 2, 'Should have 2 changes');

      const content = await readFile(TEST_README, 'utf-8');
      assert.ok(content.includes('## License'), 'Should include appended section');
      assert.ok(content.includes('npm run test'), 'Should include replaced text');
    });
  });

  describe('update() - error handling', () => {
    it('should handle file not found', async () => {
      const result = await updater.update('/nonexistent/file.md', [
        {
          type: 'append',
          content: 'test',
        },
      ]);

      assert.strictEqual(result.success, false, 'Update should fail');
      assert.ok(
        result.error?.includes('File not found'),
        'Error should mention file not found'
      );
    });
  });
});
