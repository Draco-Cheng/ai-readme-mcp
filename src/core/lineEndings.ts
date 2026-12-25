/**
 * Line endings of a README that gets edited.
 *
 * A Windows checkout has CRLF files, while the text an agent sends has LF. Edit
 * on LF text and write the file back with the ending it had. Otherwise the new
 * lines end in LF between CRLF lines, and a search text that spans two lines is
 * not found.
 */

export type LineEnding = '\n' | '\r\n';

/** The ending most lines have, so a file that is already mixed becomes uniform. LF when there is no majority. */
export function detectLineEnding(text: string): LineEnding {
  const all = text.split('\n').length - 1;
  const crlf = text.split('\r\n').length - 1;
  return crlf > all - crlf ? '\r\n' : '\n';
}

export function toLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** Give LF text the line ending of the file it goes into. */
export function withLineEnding(lfText: string, ending: LineEnding): string {
  return ending === '\n' ? lfText : lfText.replace(/\n/g, ending);
}
