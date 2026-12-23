/**
 * Make text from the checked repo safe to print, as one line.
 *
 * In CI that repo can be a stranger's pull request. The GitHub runner executes
 * any output line that starts with `::` or contains `##[`, on stdout and stderr,
 * and a terminal obeys control characters. A README heading, a directory name or
 * the source excerpt in a JSON parse error can hold all three.
 */
export function printable(text: string): string {
  return text
    .replace(/\p{Cc}+/gu, ' ')
    .replace(/^(\s*:)(?=:)/, '$1 ')
    .replace(/##\[/g, '## [');
}
