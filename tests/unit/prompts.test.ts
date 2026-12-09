import { describe, it } from 'node:test';
import assert from 'node:assert';
import { existsSync, readdirSync, readFileSync } from 'fs';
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

describe('SKILL.md frontmatter stays strict-YAML safe', () => {
  // Claude Code reads frontmatter leniently; Copilot CLI uses a strict YAML parser
  // and skips the whole skill on a plain scalar containing ": " (mapping values are
  // not allowed in this context). Quote the value or reword it.
  it('has no ": " inside an unquoted value', () => {
    const files = [
      ...readdirSync(SKILLS).map((d) => join(SKILLS, d, 'SKILL.md')),
      join(process.cwd(), 'clawhub', 'skills', 'SKILL.md'),
    ].filter((f) => existsSync(f));
    assert.ok(files.length >= 4);
    for (const file of files) {
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
      for (const line of fm.split(/\r?\n/)) {
        const m = /^[A-Za-z][\w-]*:\s+(.+)$/.exec(line);
        if (!m || /^["'|>]/.test(m[1]!)) continue;
        assert.doesNotMatch(m[1]!, /: |:$/, `${file}: unquoted value contains ": " -> ${line.slice(0, 80)}`);
      }
    }
  });

  // Agent Skills spec: allowed-tools is one space-delimited string. awesome-copilot's
  // `vally lint` rejects a YAML list ("must be a space-delimited string, got object").
  it('writes allowed-tools as a space-delimited string, not a list', () => {
    for (const dir of readdirSync(SKILLS)) {
      const file = join(SKILLS, dir, 'SKILL.md');
      if (!existsSync(file)) continue;
      const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, 'utf8'))?.[1] ?? '';
      assert.doesNotMatch(fm, /^allowed-tools:\s*$/m, `${file}: allowed-tools is a list`);
    }
  });
});
