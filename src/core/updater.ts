import { readFile, writeFile } from 'fs/promises';
import { existsSync } from 'fs';
import { dirname } from 'path';
import { FENCE } from './rules.js';

export interface UpdateOperation {
  type: 'replace' | 'append' | 'prepend' | 'insert-after' | 'insert-before' | 'rewrite';
  section?: string; // Section heading to target (e.g., "## Coding Conventions")
  searchText?: string; // Text to search for (replace; omit it to replace all of `section`)
  content: string; // Content to add/replace
}

export interface UpdateResult {
  success: boolean;
  changes: {
    operation: string;
    section?: string;
    linesAdded: number;
    linesRemoved: number;
  }[];
  error?: string;
}

/**
 * A caller's `searchText` almost always comes from the LLM re-typing a
 * remembered version of the file rather than an exact copy — one changed
 * dash, quote, or dropped word and the replace fails with no clue why. Find
 * the window in `content` most similar to `searchText` (same line count,
 * scored by line-level Jaccard similarity) so the error can show it — the
 * diff between "what you sent" and "what's actually there" is usually
 * obvious once both are visible.
 */
function findClosestMatch(content: string, searchText: string): string | null {
  const contentLines = content.split('\n');
  const searchLines = searchText.split('\n');
  const windowSize = searchLines.length;
  if (contentLines.length < windowSize) return null;

  const tokenSet = (line: string) => new Set(line.trim().split(/\s+/).filter(Boolean));
  const searchTokens = searchLines.map(tokenSet);

  const lineSimilarity = (a: Set<string>, b: Set<string>): number => {
    if (a.size === 0 && b.size === 0) return 1;
    let intersection = 0;
    for (const tok of a) if (b.has(tok)) intersection++;
    const union = a.size + b.size - intersection;
    return union === 0 ? 1 : intersection / union;
  };

  let bestScore = -1;
  let bestStart = 0;
  for (let start = 0; start <= contentLines.length - windowSize; start++) {
    let score = 0;
    for (let i = 0; i < windowSize; i++) {
      score += lineSimilarity(tokenSet(contentLines[start + i]!), searchTokens[i]!);
    }
    score /= windowSize;
    if (score > bestScore) {
      bestScore = score;
      bestStart = start;
    }
  }

  // Below this, the "closest" window is just noise — showing it would mislead
  // more than help, so let the caller fall back to a generic message.
  if (bestScore < 0.3) return null;

  return contentLines.slice(bestStart, bestStart + windowSize).join('\n');
}

/**
 * ReadmeUpdater - Handles updating AI_README.md files
 *
 * Features:
 * - Section-based updates
 * - Multiple operation types (append, prepend, replace, insert-after, insert-before)
 * - Detailed change tracking
 *
 * Note: Version control is handled by Git. Use git diff/revert for rollback.
 */
export class ReadmeUpdater {
  constructor() {
    // No configuration needed
  }

  /**
   * Update a README file with given operations
   *
   * @param readmePath - Path to the AI_README.md file
   * @param operations - List of update operations
   * @returns Update result with changes
   */
  async update(
    readmePath: string,
    operations: UpdateOperation[]
  ): Promise<UpdateResult> {
    try {
      // Check if parent directory exists
      const dir = dirname(readmePath);
      if (!existsSync(dir)) {
        return {
          success: false,
          error: `File not found: ${readmePath}`,
          changes: [],
        };
      }

      // Read current content (empty string if file doesn't exist or is empty)
      let content = '';
      if (existsSync(readmePath)) {
        content = await readFile(readmePath, 'utf-8');
      }

      // Apply operations
      let updatedContent = content;
      const changes: UpdateResult['changes'] = [];

      for (const operation of operations) {
        const result = await this.applyOperation(updatedContent, operation);
        updatedContent = result.content;
        changes.push(result.change);
      }

      // Normalize: collapse 3+ consecutive blank lines to 2, ensure single trailing newline
      updatedContent = updatedContent.replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n');

      // Write updated content
      await writeFile(readmePath, updatedContent, 'utf-8');

      return {
        success: true,
        changes,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        changes: [],
      };
    }
  }

  /**
   * Apply a single update operation to content
   *
   * @param content - Current content
   * @param operation - Operation to apply
   * @returns Updated content and change info
   */
  private async applyOperation(
    content: string,
    operation: UpdateOperation
  ): Promise<{ content: string; change: UpdateResult['changes'][0] }> {
    const lines = content.split('\n');
    let updatedLines = [...lines];
    let linesAdded = 0;
    let linesRemoved = 0;

    switch (operation.type) {
      case 'rewrite': {
        // Replace the entire file content. Use this when the file is bloated
        // beyond repair or has duplicated content that makes targeted replace
        // impractical. Caller is responsible for providing the full new content.
        const previousLines = updatedLines.length;
        updatedLines = operation.content.split('\n');
        linesAdded = updatedLines.length;
        linesRemoved = previousLines;
        break;
      }

      case 'append': {
        // Add content to the end
        updatedLines.push('', operation.content);
        linesAdded = operation.content.split('\n').length + 1;
        break;
      }

      case 'prepend': {
        // Add content to the beginning
        updatedLines.unshift(operation.content, '');
        linesAdded = operation.content.split('\n').length + 1;
        break;
      }

      case 'replace': {
        const originalContent = updatedLines.join('\n');

        // If file is empty, fall back to prepend instead of failing
        if (originalContent.trim() === '') {
          updatedLines = [operation.content];
          linesAdded = operation.content.split('\n').length;
          break;
        }

        // A whole section by its heading. Moving a section out used to need all of
        // it retyped as searchText; one wrong character failed the replace and left
        // the old copy behind.
        if (!operation.searchText) {
          if (!operation.section) {
            throw new Error('replace needs searchText, or section to replace a whole section');
          }
          const start = this.findSectionIndex(updatedLines, operation.section);
          if (start === -1) {
            throw new Error(`Section not found: ${operation.section}`);
          }
          const end = this.findSectionEnd(updatedLines, start);
          // Both of these would delete far more than the caller meant.
          const level = this.getSectionLevel(operation.section.trim());
          if (level === 0) {
            throw new Error(`Not a heading: ${operation.section}. To replace a line, pass it as searchText`);
          }
          if (level === 1 && this.nextHeading(updatedLines, start, 6) < end) {
            throw new Error(`${operation.section} holds every section of the file. Name one section, or use rewrite`);
          }
          const replacement = operation.content ? [...operation.content.split('\n'), ''] : [];
          updatedLines.splice(start, end - start, ...replacement);
          linesRemoved = end - start;
          linesAdded = replacement.length;
          break;
        }

        // Try exact match first
        let newContent = originalContent.replace(operation.searchText, operation.content);

        // If exact match fails, try normalized match (trim each line, collapse blank lines)
        if (originalContent === newContent) {
          const normalize = (s: string) =>
            s.split('\n').map(l => l.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

          const normalizedOriginal = normalize(originalContent);
          const normalizedSearch = normalize(operation.searchText);

          if (normalizedOriginal.includes(normalizedSearch)) {
            // Find and replace using normalized positions mapped back to original
            const searchLines = normalizedSearch.split('\n');
            const originalLines = originalContent.split('\n');
            const trimmedLines = originalLines.map(l => l.trimEnd());

            // Find the start line where normalized search begins
            outer: for (let i = 0; i <= trimmedLines.length - searchLines.length; i++) {
              for (let j = 0; j < searchLines.length; j++) {
                if (trimmedLines[i + j] !== searchLines[j]) continue outer;
              }
              // Found match at line i
              const matched = originalLines.slice(i, i + searchLines.length).join('\n');
              newContent = originalContent.replace(matched, operation.content);
              break;
            }
          }
        }

        if (originalContent === newContent) {
          const closest = findClosestMatch(originalContent, operation.searchText);
          const hint = closest
            ? `\n\nClosest match in the file (searchText must match this EXACTLY, including punctuation/whitespace):\n${closest}`
            : '';
          throw new Error(`Text not found: ${operation.searchText}${hint}`);
        }

        updatedLines = newContent.split('\n');
        linesRemoved = operation.searchText.split('\n').length;
        linesAdded = operation.content.split('\n').length;
        break;
      }

      case 'insert-after': {
        // Insert content after a section
        if (!operation.section) {
          throw new Error('section is required for insert-after operation');
        }

        const sectionIndex = this.findSectionIndex(updatedLines, operation.section);
        if (sectionIndex === -1) {
          throw new Error(`Section not found: ${operation.section}`);
        }

        // Find the end of the section content
        const insertIndex = this.findSectionEnd(updatedLines, sectionIndex);
        updatedLines.splice(insertIndex, 0, '', operation.content);
        linesAdded = operation.content.split('\n').length + 1;
        break;
      }

      case 'insert-before': {
        // Insert content before a section
        if (!operation.section) {
          throw new Error('section is required for insert-before operation');
        }

        const sectionIndex = this.findSectionIndex(updatedLines, operation.section);
        if (sectionIndex === -1) {
          throw new Error(`Section not found: ${operation.section}`);
        }

        updatedLines.splice(sectionIndex, 0, operation.content, '');
        linesAdded = operation.content.split('\n').length + 1;
        break;
      }

      default:
        throw new Error(`Unknown operation type: ${operation.type}`);
    }

    return {
      content: updatedLines.join('\n'),
      change: {
        operation: operation.type,
        section: operation.section,
        linesAdded,
        linesRemoved,
      },
    };
  }

  /**
   * Find the index of a section heading
   *
   * @param lines - Content lines
   * @param section - Section heading (e.g., "## Coding Conventions")
   * @returns Index of the section, or -1 if not found
   */
  private findSectionIndex(lines: string[], section: string): number {
    let inFence = false;
    return lines.findIndex((raw) => {
      const line = raw.trim();
      // The same heading inside a code block is an example.
      if (FENCE.test(line)) inFence = !inFence;
      return !inFence && line === section.trim();
    });
  }

  /**
   * Find the end of a section (before the next section of same or higher level)
   *
   * @param lines - Content lines
   * @param startIndex - Index of the section heading
   * @returns Index where the section ends
   */
  private findSectionEnd(lines: string[], startIndex: number): number {
    const startLine = lines[startIndex];
    if (!startLine) {
      return lines.length;
    }

    return this.nextHeading(lines, startIndex, this.getSectionLevel(startLine.trim()));
  }

  /** Index of the first heading after `startIndex` that is `maxLevel` or higher, or the end. */
  private nextHeading(lines: string[], startIndex: number, maxLevel: number): number {
    let inFence = false;
    for (let i = startIndex + 1; i < lines.length; i++) {
      const line = (lines[i] ?? '').trim();
      // A "# comment" in a code block, or "#123" in prose, is not a heading.
      if (FENCE.test(line)) inFence = !inFence;
      const level = inFence ? 0 : this.getSectionLevel(line);
      if (level > 0 && level <= maxLevel) return i;
    }
    return lines.length;
  }

  /**
   * Get the heading level of a markdown section
   *
   * @param line - Line containing a heading
   * @returns Heading level (1-6)
   */
  private getSectionLevel(line: string): number {
    const match = line.match(/^(#{1,6})\s/);
    return match && match[1] ? match[1].length : 0;
  }
}
