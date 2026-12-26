/**
 * MCP Tool: get_rules_for_diff
 * The AI_README rules a set of changed files must follow, each README once.
 */

import { z } from 'zod';
import { ReadmeValidator } from '../core/validator.js';
import { resolveExcludePatterns } from '../core/scanner.js';
import { changedFilesFromGit, collectDiffRules, formatDiffRules } from '../core/diffRules.js';

export const rulesForDiffSchema = z.object({
  projectRoot: z
    .string()
    .describe('The root directory of the project. Use the current working directory (e.g., from environment or pwd).'),
  files: z
    .array(z.string())
    .optional()
    .describe(
      'Changed files, relative to projectRoot. When given, git is not consulted. ' +
        'Use this for a PR diff or any file list you already have. Give a moved file with both its paths.'
    ),
  base: z
    .string()
    // A leading '-' would reach git as an option (`--output=<file>` writes a file).
    .refine((ref) => !ref.startsWith('-'), { message: 'base must be a git ref, not an option' })
    .optional()
    .describe(
      'Git ref to compare against, e.g. "origin/main". Collects files changed on this branch since it left base. ' +
        'Ignored when files is given. Omit both to check uncommitted work only.'
    ),
  includeUncommitted: z
    .boolean()
    .optional()
    .default(true)
    .describe('With base: also include uncommitted and untracked files (default true).'),
  excludePatterns: z.array(z.string()).optional().describe('Glob patterns to exclude'),
});

export type RulesForDiffInput = z.infer<typeof rulesForDiffSchema>;

export async function getRulesForDiff(input: RulesForDiffInput) {
  const { projectRoot, files, base, includeUncommitted, excludePatterns } = input;
  const config = await ReadmeValidator.loadConfig(projectRoot);
  const resolvedExcludes = resolveExcludePatterns(excludePatterns, config?.excludePatterns);

  const changed =
    files && files.length > 0
      ? { files, untracked: [] }
      : await changedFilesFromGit(projectRoot, base, includeUncommitted);
  const result = await collectDiffRules(projectRoot, changed.files, resolvedExcludes, changed.untracked);
  return { ...result, formattedPrompt: formatDiffRules(result) };
}
