/**
 * AIReadmeScanner - Scans project directories for AI_README.md files
 */

import { glob } from 'glob';
import { readFile } from 'fs/promises';
import { dirname, join, sep } from 'path';
import { printable } from './printable.js';
import type { ReadmeEntry, ReadmeIndex, ScannerOptions } from '../types/index.js';

/**
 * Always-ignored globs. A user's config `excludePatterns` AUGMENT these (never
 * replace them), so adding a project-specific ignore can't accidentally start
 * scanning node_modules. See resolveExcludePatterns().
 */
export const DEFAULT_EXCLUDE_PATTERNS = [
  '**/node_modules/**',
  '**/.git/**',
  '**/dist/**',
  '**/build/**',
  '**/.next/**',
  '**/coverage/**',
  // With `dot: true` the scanner walks dot-directories. Claude Code worktrees
  // and monorepo build caches hold copies of the repo (an AI_README twice), and
  // virtualenvs are large trees that never hold project conventions.
  '**/.claude/worktrees/**',
  '**/.nx/**',
  '**/.turbo/**',
  '**/.venv/**',
];

/**
 * Resolve the exclude globs for a tool call. Precedence:
 *   per-call argument (explicit) → REPLACES (back-compat: a caller that passes
 *     its own list gets exactly that, as before).
 *   otherwise → built-in defaults PLUS the project's config excludePatterns
 *     (config augments, never replaces, so node_modules can't slip back in).
 */
export function resolveExcludePatterns(
  perCall: string[] | undefined,
  configPatterns: string[] | undefined
): string[] {
  if (perCall && perCall.length > 0) return perCall;
  if (configPatterns && configPatterns.length > 0) {
    return [...DEFAULT_EXCLUDE_PATTERNS, ...configPatterns];
  }
  return DEFAULT_EXCLUDE_PATTERNS;
}

export class AIReadmeScanner {
  private projectRoot: string;
  private options: Required<ScannerOptions>;

  constructor(projectRoot: string, options?: ScannerOptions) {
    this.projectRoot = projectRoot;
    this.options = {
      excludePatterns: options?.excludePatterns || DEFAULT_EXCLUDE_PATTERNS,
      cacheContent: options?.cacheContent ?? true,
      readmeFilename: options?.readmeFilename || 'AI_README.md',
    };
  }

  /**
   * Scan the project directory for AI_README.md files
   */
  async scan(): Promise<ReadmeIndex> {
    const pattern = `**/${this.options.readmeFilename}`;
    const ignore = this.options.excludePatterns;

    // Find all AI_README.md files
    const files = await glob(pattern, {
      cwd: this.projectRoot,
      ignore,
      absolute: false,
      nodir: true,
      // Dot-directories hold real conventions (.github/ CI rules, .claude/,
      // .devcontainer/). glob skips them by default, which made a
      // .github/AI_README.md invisible to every tool. `.git` stays out via
      // DEFAULT_EXCLUDE_PATTERNS.
      dot: true,
    });

    // Build ReadmeEntry objects
    const readmes: ReadmeEntry[] = [];

    for (const file of files) {
      const entry = await this.createReadmeEntry(file);
      readmes.push(entry);
    }

    // Sort by level (root first, then deeper levels)
    readmes.sort((a, b) => a.level - b.level);

    return {
      projectRoot: this.projectRoot,
      readmes,
      lastUpdated: new Date(),
    };
  }

  /**
   * Create a ReadmeEntry from a file path
   */
  private async createReadmeEntry(filePath: string): Promise<ReadmeEntry> {
    // Forward slashes everywhere. Only Windows separates with a backslash; elsewhere
    // it is part of a name, and converting `\x` would make the path absolute.
    const normalizedPath = sep === '\\' ? filePath.replace(/\\/g, '/') : filePath;
    const dir = dirname(normalizedPath);
    const level = dir === '.' ? 0 : dir.split('/').length;
    const scope = dir === '.' ? 'root' : dir.replace(/\//g, '-');

    // Generate glob patterns this README covers
    const patterns = this.generatePatterns(dir);

    // Optionally cache content
    let content: string | undefined;
    if (this.options.cacheContent) {
      try {
        const fullPath = join(this.projectRoot, filePath);
        content = await readFile(fullPath, 'utf-8');
      } catch (error) {
        console.error(printable(`Failed to read ${filePath}: ${error}`));
      }
    }

    return {
      path: normalizedPath,
      scope,
      level,
      patterns,
      content,
    };
  }

  /**
   * Generate glob patterns that this README covers
   */
  private generatePatterns(dir: string): string[] {
    if (dir === '.') {
      return ['**/*']; // Root level covers everything
    }

    return [
      `${dir}/**/*`,  // All files in this directory and subdirectories
      `${dir}/*`,     // Direct children
    ];
  }

  /**
   * Refresh the scan (re-scan the project)
   */
  async refresh(): Promise<ReadmeIndex> {
    return this.scan();
  }

  /**
   * Get the project root directory
   */
  getProjectRoot(): string {
    return this.projectRoot;
  }

  /**
   * Get current scanner options
   */
  getOptions(): Required<ScannerOptions> {
    return { ...this.options };
  }
}
