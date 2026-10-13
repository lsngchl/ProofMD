/** Gives text the LF line endings a textarea uses, so it compares equal to the editor's value. */
export function normalizeNewlines(text) {
  return text.replace(/\r\n?/gu, "\n");
}

/** The character index where 1-based `line` of LF text starts, clamped to the text. */
export function lineStartIndex(text, line) {
  let index = 0;
  for (let current = 1; current < line; current++) {
    const next = text.indexOf("\n", index);
    if (next === -1) return index;
    index = next + 1;
  }
  return index;
}
