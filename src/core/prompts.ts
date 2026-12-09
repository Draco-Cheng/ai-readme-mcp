/**
 * MCP prompts built from the Claude Code plugin's skills.
 *
 * Users who install only the MCP server (Cursor, VS Code, Claude Desktop, or
 * Claude Code without the plugin) get no skills. MCP prompts are the portable
 * equivalent: clients list them as slash commands. Only user-invoked workflows
 * are exposed; a skill the model triggers on its own (`ai-readme`) gains
 * little as a prompt.
 *
 * SKILL.md stays the single source. The text is read at request time and
 * adapted: frontmatter dropped, plugin-scoped tool names
 * (`mcp__plugin_ai-readme_ai-readme-manager__x`) reduced to the bare tool name,
 * which every client resolves to this server's tool.
 */

import { readFileSync } from 'fs';
import { join } from 'path';

export interface PromptArgument {
  name: string;
  description: string;
  required: boolean;
}

export interface PromptDefinition {
  name: string;
  /** Skill folder under the skills directory */
  skill: string;
  argument: PromptArgument;
}

export const PROMPTS: PromptDefinition[] = [
  {
    name: 'check',
    skill: 'check',
    argument: {
      name: 'target',
      description: 'branch (default), staged, <ref>..<ref>, or #<pr>',
      required: false,
    },
  },
  {
    name: 'learn',
    skill: 'learn',
    argument: {
      name: 'context',
      description: 'What went wrong, or a commit / PR to learn from',
      required: false,
    },
  },
];

const PLUGIN_TOOL_PREFIX = /mcp__plugin_ai-readme_ai-readme-manager__/g;

/** Split SKILL.md into its frontmatter description and its body. */
export function parseSkill(raw: string): { description: string; body: string } {
  const text = raw.replace(/^﻿/, '');
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!match) return { description: '', body: text.trim() };
  const frontmatter = match[1] ?? '';
  const description = /^description:\s*(.+)$/m.exec(frontmatter)?.[1]?.trim().replace(/^["']|["']$/g, '') ?? '';
  return { description, body: text.slice(match[0].length).trim() };
}

function readSkill(skillsDir: string, prompt: PromptDefinition) {
  return parseSkill(readFileSync(join(skillsDir, prompt.skill, 'SKILL.md'), 'utf-8'));
}

export function listPrompts(skillsDir: string) {
  return PROMPTS.map((prompt) => ({
    name: prompt.name,
    description: readSkill(skillsDir, prompt).description,
    arguments: [prompt.argument],
  }));
}

/**
 * The prompt text for one workflow, or undefined for an unknown name.
 * @param args - argument values from the client, keyed by argument name
 */
export function renderPrompt(
  skillsDir: string,
  name: string,
  args: Record<string, string> = {}
): { description: string; text: string } | undefined {
  const prompt = PROMPTS.find((p) => p.name === name);
  if (!prompt) return undefined;
  const { description, body } = readSkill(skillsDir, prompt);
  const value = args[prompt.argument.name]?.trim();
  const header = value
    ? `Run the workflow below. ${prompt.argument.name}: ${value}`
    : 'Run the workflow below.';
  return { description, text: `${header}\n\n${body.replace(PLUGIN_TOOL_PREFIX, '')}` };
}
