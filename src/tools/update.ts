import { z } from 'zod';
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';
import { relative } from 'path';
import { ReadmeUpdater, UpdateOperation } from '../core/updater.js';
import { ReadmeValidator } from '../core/validator.js';
import { pickWritingGuideTier, renderWritingGuide } from '../core/writingGuide.js';
import { buildOverBudgetGuidance } from '../core/overBudgetGuidance.js';
import { DEFAULT_VALIDATION_CONFIG } from '../types/index.js';
import { resolveReadmeForWrite } from '../core/paths.js';
import { AIReadmeScanner, resolveExcludePatterns } from '../core/scanner.js';
import { findRelatedRules, renderRelatedRules } from '../core/overlap.js';

/**
 * Zod schema for update operation
 */
const updateOperationSchema = z.object({
  type: z.enum(['replace', 'append', 'prepend', 'insert-after', 'insert-before', 'rewrite']).describe(
    'Type of update operation. PREFER targeted operations for normal edits — rewrite is a last resort.\n' +
    '- "replace": targeted text replacement (default choice for editing existing content). With section and no searchText: replaces that whole section (heading, body, sub-headings); content "" deletes it\n' +
    '- "insert-after" / "insert-before": add content around a section heading\n' +
    '- "append" / "prepend": add at file boundaries\n' +
    '- "rewrite": replace the ENTIRE file content. ONLY use when the file is corrupted, duplicated, or so bloated that targeted operations are impractical. NEVER use for small additions or single-section updates — those should use replace or insert-after.'
  ),
  section: z.string().optional().describe(
    'Section heading to target (e.g., "## Coding Conventions"). With searchText: picks the match inside it when there are several'
  ),
  searchText: z.string().optional().describe(
    'Text to search for (replace needs this or section). Must match ONE place: add a neighbouring line if it occurs more than once'
  ),
  content: z.string().describe(
    'Content to add/replace (rewrite: full new file).\n' +
    'Format = bulleted keywords, NOT prose paragraphs. 1 bullet ("- ") = 1 fact AI\'d get wrong from code (+why only if it stops reversion). A run-on sentence chaining facts with ";"/"then"/"—" is a wall: break it into separate bullets. Fragments.\n' +
    'KEEP = the fact (rule/invariant/trap) + why. DROP = how-to AI reads from code: WHERE it lives (paths, template names), WHAT toggles it (flags, env), the step-by-step mechanism → ONE pointer "See <file>." Naming a file is fine; describing its contents is not. Also DROP counts that go stale ("412 products") and facts about one line of one file (→ code comment there).\n' +
    'Holds for most directories under a parent: record it in the parent\'s README, not in each child. Not for a rule about two of them: every other directory below would pay for it.\n' +
    'Ties two directories together (hand-synced copy, contract, "change X → change Y"): record it ONCE and name the other side\'s file path. get_context_for_file shows it to whoever edits that file.\n' +
    'Before append/insert, look at the target section: if it is already a dense block, add your facts as new bullets and break the existing wall into bullets too — never grow the paragraph.\n' +
    '  ❌ (wall) "Sellable = ... − reserve% then capped at max_listed; orders reserve via committed_quantity, lots untouched until ship; status→inventory only via apply_order_status_transition; ship drains UNSPEC-first."  — 4 facts in one run-on line\n' +
    '  ✅ (bullets, 1 fact each)\n' +
    '       - Sellable = max(0, min(max_listed, Σ(lot.qty−mother)−reserve%) − committed)\n' +
    '       - Orders reserve via `committed_quantity` — lots untouched until ship (UNSPEC-first)\n' +
    '       - status→inventory ONLY via `apply_order_status_transition` (HTTP + chat), never direct stock_quantity writes\n' +
    '  ❌ "Migrations auto-run via Helm pre-install/pre-upgrade hook Job (helm/templates/migrate-job.yaml, gated by migrations.enabled)..."  — mechanism + path + flag = how-to\n' +
    '  ✅ "- Migrations auto-run on deploy; failure blocks rollout → code never outruns schema. Never `kubectl exec` alembic by hand. See helm/templates/migrate-job.yaml."'
  ),
});

/**
 * Zod schema for update_ai_readme tool
 */
export const updateSchema = z.object({
  readmePath: z.string().describe('Path to the AI_README.md file to update: relative to projectRoot, or absolute. Must be named AI_README.md and lie inside projectRoot; anything else is refused.'),
  projectRoot: z
    .string()
    .describe('Project root directory. Config (.aireadme.config.json) is read from here.'),
  operations: z.array(updateOperationSchema).describe(
    'List of update operations to perform'
  ),
});

export type UpdateInput = z.infer<typeof updateSchema>;

/**
 * Update an AI_README.md file with specified operations
 *
 * @param input - Update parameters
 * @returns Update result with changes
 *
 * @example
 * ```typescript
 * await updateAIReadme({
 *   readmePath: 'apps/frontend/AI_README.md',
 *   operations: [{
 *     type: 'insert-after',
 *     section: '## Directory Structure',
 *     content: '├── src/hooks/  # Custom React hooks'
 *   }]
 * });
 * ```
 *
 * Note: Changes are immediately written to the file.
 * Use git to track changes and rollback if needed.
 */
export async function updateAIReadme(input: UpdateInput) {
  const { readmePath, projectRoot, operations } = input;
  // Read and write against projectRoot, but keep readmePath as given for messages.
  // Only AI_README.md files inside projectRoot can be written.
  let filePath: string;
  try {
    filePath = resolveReadmeForWrite(projectRoot, readmePath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, readmePath, error: message, summary: message };
  }

  // Snapshot pre-edit health so we can distinguish "AI made it worse" from
  // "file was already broken before this edit" — phrasing changes accordingly.
  const config = await ReadmeValidator.loadConfig(projectRoot);
  const tokenBudget = config?.tokenBudget ?? DEFAULT_VALIDATION_CONFIG.tokenBudget;
  const preValidator = new ReadmeValidator(config || undefined);
  const before = existsSync(filePath)
    ? await preValidator.validate(filePath).catch(() => null)
    : null;
  const beforeScore = before?.score ?? 100;
  const beforeTokens = before?.stats?.tokens ?? 0;
  const beforeContent = before ? await readFile(filePath, 'utf-8') : '';

  const updater = new ReadmeUpdater();

  // Perform update
  const result = await updater.update(filePath, operations as UpdateOperation[]);

  if (!result.success) {
    return {
      success: false,
      readmePath,
      error: result.error,
      summary: `Failed to update ${readmePath}: ${result.error}`,
    };
  }

  // Auto-validate after update
  try {
    const validator = new ReadmeValidator(config || undefined);
    const validation = await validator.validate(filePath);

    // Collect validation warnings
    const warnings = validation.issues
      .filter(i => i.type === 'warning' || i.type === 'error')
      .map(i => `[${i.type.toUpperCase()}] ${i.message}${i.line ? ` (line ${i.line})` : ''}`);

    const workflowTip = result.changes.some(c =>
      c.operation === 'replace' || c.operation === 'append' || c.operation === 'prepend'
    )
      ? '\n\n💡 NEXT STEP: Use get_context_for_file before writing code to ensure you\'re following the updated conventions.'
      : '';

    const compressTip = validation.issues.some(
      i => i.rule === 'filler-language' || (i.rule === 'token-count' && i.type !== 'info')
    )
      ? `\n\n💡 Run compress_ai_readme on ${readmePath} to reduce token footprint. Use dryRun:true first to preview.`
      : '';

    // Tiered writing-guide reminder. Phrasing depends on whether this edit
    // made things worse (you broke it → corrective) or the file was already
    // unhealthy before (heads-up → opportunity to fix). AI shrugs off accusations
    // when "it wasn't me", so don't accuse if the data doesn't support it.
    const tier = pickWritingGuideTier(validation.score ?? 100, validation.stats?.tokens ?? 0, tokenBudget);
    const guide = renderWritingGuide(tier, tokenBudget);
    const tokens = validation.stats?.tokens ?? 0;
    const score = validation.score ?? 0;
    const SCORE_REGRESSION = 10;
    const TOKEN_REGRESSION = 50;
    const madeWorse =
      before !== null &&
      (score < beforeScore - SCORE_REGRESSION || tokens > beforeTokens + TOKEN_REGRESSION);
    const delta = before !== null
      ? ` (was: ${beforeScore}/${beforeTokens}t → now: ${score}/${tokens}t)`
      : '';

    // For the severe (full) tier, decide SPLIT vs REWRITE the same way compress
    // does — a single subsystem section dominating the file should be relocated,
    // not squeezed. Without this, update only ever says "rewrite", so an edit that
    // pushes a subsystem-heavy file over budget forces the agent to either delete
    // load-bearing safety rules or give up at the <400 gate.
    let fullTierGuidance: { instruction: string; mode: 'split' | 'restructure' | 'rewrite' } | null = null;
    if (tier === 'full') {
      const splitThreshold =
        config?.sectionSplitThreshold ?? DEFAULT_VALIDATION_CONFIG.sectionSplitThreshold;
      const content = await readFile(filePath, 'utf-8').catch(() => '');
      fullTierGuidance = buildOverBudgetGuidance(
        readmePath,
        content,
        tokens,
        score,
        splitThreshold,
        tokenBudget
      );
    }

    let writingGuideTip = '';
    if (tier === 'full' && madeWorse) {
      writingGuideTip = `\n\n🚨 STOP — your edit made ${readmePath} worse${delta}.\nThis isn't a patch problem.${fullTierGuidance!.instruction}`;
    } else if (tier === 'full') {
      writingGuideTip = fullTierGuidance!.instruction;
    } else if (tier === 'light' && madeWorse) {
      writingGuideTip = `\n\n⚠️  Your edit is pushing ${readmePath} off-spec${delta}. Tighten it now before adding more:\n\n${guide}`;
    } else if (tier === 'light') {
      writingGuideTip = `\n\n💡 ${readmePath} is drifting (${tokens} tokens, score ${score}/100). Consider tightening it next time you touch this file:\n\n${guide}`;
    }

    // The rest of the project, checked for rules on the same subject: the one
    // moment the writer still knows which of two conflicting rules is current.
    const scanner = new AIReadmeScanner(projectRoot, {
      excludePatterns: resolveExcludePatterns(undefined, config?.excludePatterns),
    });
    const { readmes } = await scanner.scan();
    const editedPath = relative(projectRoot, filePath).replace(/\\/g, '/');
    const relatedTip = renderRelatedRules(findRelatedRules(readmes, editedPath, beforeContent));

    // Experiment: when the file is in 'full' tier (severely broken), return
    // success:false so AI treats this as a failed tool call rather than a
    // successful-with-warnings one. The edit was actually applied, but we want
    // AI to halt and act on the over-budget instruction (split or rewrite).
    const reportSuccess = tier !== 'full';
    const fix = fullTierGuidance?.mode ?? 'rewrite';
    const failureBanner = !reportSuccess
      ? `❌ Update applied, but the file is unusable as AI context (${tokens} tokens, score ${score}/100). Returning success:false to force you to handle the ${fix} before continuing. The edit IS on disk — do not re-apply it. Just do the ${fix} described below.\n\n`
      : '';

    return {
      success: reportSuccess,
      readmePath,
      changes: result.changes,
      summary: `${failureBanner}Successfully updated ${readmePath} with ${result.changes.length} operation(s). Use 'git diff' to review changes.${relatedTip}${workflowTip}${compressTip}${writingGuideTip}`,
      validation: {
        valid: validation.valid,
        score: validation.score,
        warnings: warnings.length > 0 ? warnings : undefined,
        stats: validation.stats,
      },
    };
  } catch (validationError) {
    // If validation fails, still return success for the update
    return {
      success: true,
      readmePath,
      changes: result.changes,
      summary: `Successfully updated ${readmePath} with ${result.changes.length} operation(s). Use 'git diff' to review changes.`,
      validation: {
        valid: false,
        error: validationError instanceof Error ? validationError.message : 'Validation failed',
      },
    };
  }
}
