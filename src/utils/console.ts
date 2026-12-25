import { stripVTControlCharacters } from "node:util";

// Longest console row kept in one piece. A guest that never sends a newline can't grow memory past it.
export const MAX_ROW_LENGTH = 4096;

// Most console text one reply carries.
const MAX_REPLY_LENGTH = 64 * 1024;

// Take out colour codes, and the carriage returns that some guests send before a newline and some after.
export function cleanRow(row: string): string {
  return stripVTControlCharacters(row).replace(/^\r+|\r+$/g, "");
}

// The newest rows that fit in a reply, with a note when older ones didn't.
export function newestRows(rows: string[]): string {
  let first = rows.length;
  let length = 0;
  while (first > 0 && length + rows[first - 1].length < MAX_REPLY_LENGTH) {
    first--;
    length += rows[first].length + 1;
  }
  const text = rows.slice(first).join("\n");
  return first === 0 ? text : `(${first} older rows left out)\n${text}`;
}
