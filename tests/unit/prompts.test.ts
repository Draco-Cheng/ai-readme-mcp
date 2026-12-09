import { describe, it } from 'node:test';
import assert from 'node:assert';
import { join } from 'path';
import { listPrompts, parseSkill, renderPrompt } from '../../src/core/prompts.js';

const SKILLS = join(process.cwd(), 'claude-plugin', 'skills');

describe('MCP prompts from plugin skills', () => {
  it('lists check and learn with their skill descriptions', () => {
    const prompts = listPrompts(SKILLS);
    assert.deepStrictEqual(prompts.map((p) => p.name), ['check', 'learn']);
    for (const p of prompts) {
      assert.ok(p.description.length > 20, `${p.name} has a description`);
      assert.strictEqual(p.arguments.length, 1);
      assert.strictEqual(p.arguments[0]!.required, false);
    }
  });

  it('drops frontmatter and plugin-scoped tool names', () => {
    const prompt = renderPrompt(SKILLS, 'check');
    assert.ok(prompt);
    assert.doesNotMatch(prompt.text, /^---/m);
    assert.doesNotMatch(prompt.text, /allowed-tools/);
    assert.doesNotMatch(prompt.text, /mcp__plugin_/);
    assert.match(prompt.text, /get_rules_for_diff/);
  });

  it('passes the argument through', () => {
    const prompt = renderPrompt(SKILLS, 'check', { target: 'staged' });
    assert.match(prompt!.text, /^Run the workflow below\. target: staged/);
  });

  it('returns undefined for an unknown prompt', () => {
    assert.strictEqual(renderPrompt(SKILLS, 'nope'), undefined);
  });

  it('parses quoted descriptions and CRLF frontmatter', () => {
    const parsed = parseSkill('---\r\nname: x\r\ndescription: "Do a thing"\r\n---\r\n\r\n# Body\r\n');
    assert.strictEqual(parsed.description, 'Do a thing');
    assert.strictEqual(parsed.body, '# Body');
  });
});
