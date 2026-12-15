// The code view's pure helpers: how much of a file is shown, and size formatting. Kept apart from the
// DOM code so it can be unit tested without a browser.

import { formatSize } from "../core/format";

/** The code view renders at most this many lines (a huge file would freeze the page). */
export const CODE_LINE_LIMIT = 5000;
/** Each rendered line shows at most this many characters (a minified bundle is one enormous line). */
export const LINE_CHAR_LIMIT = 2000;

// formatSize lives in core/format.ts; re-exported for the UI.
export { formatSize };

export type CodeSlice = { lines: string[]; total: number; truncated: boolean };

/** Cuts a line to LINE_CHAR_LIMIT characters and marks the cut with "…". Short lines come back unchanged. */
export function clipLine(line: string): string {
  if (line.length <= LINE_CHAR_LIMIT) return line;
  let end = LINE_CHAR_LIMIT;
  // JS strings count UTF-16 units: do not leave the first half of an emoji (a surrogate pair) dangling.
  const last = line.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return line.slice(0, end) + "…";
}

/** Splits file text into lines (LF or CRLF) and keeps the first CODE_LINE_LIMIT of them, each clipped to LINE_CHAR_LIMIT. */
export function sliceCode(text: string): CodeSlice {
  if (text === "") return { lines: [], total: 0, truncated: false };
  const all = text.split(/\r\n|\n/);
  if (all[all.length - 1] === "") all.pop(); // a final newline ends the last line, it does not start another
  const truncated = all.length > CODE_LINE_LIMIT;
  const shown = (truncated ? all.slice(0, CODE_LINE_LIMIT) : all).map(clipLine);
  return { lines: shown, total: all.length, truncated };
}
