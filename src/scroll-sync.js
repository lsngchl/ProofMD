/**
 * Scroll positions of the editor and the preview that show the same place, as
 * `{ editor, preview }` pairs. Keeps the pairs that increase in both, in order, so a
 * position can be mapped either way.
 */
export function monotonicPairs(pairs) {
  const kept = [];
  for (const pair of [...pairs].sort((a, b) => a.editor - b.editor)) {
    const last = kept.at(-1);
    if (!Number.isFinite(pair.editor) || !Number.isFinite(pair.preview)) continue;
    if (!last || (pair.editor > last.editor && pair.preview > last.preview)) kept.push(pair);
  }
  return kept;
}

/**
 * Maps a scroll position of one side (`from`, "editor" or "preview") to the other by
 * linear interpolation between the surrounding pairs; outside them it keeps the offset
 * from the nearest pair. Returns null without pairs.
 */
export function mapPosition(pairs, value, from, to) {
  if (pairs.length === 0) return null;
  let index = -1;
  while (index + 1 < pairs.length && pairs[index + 1][from] <= value) index++;

  if (index < 0) return pairs[0][to] - (pairs[0][from] - value);
  const before = pairs[index];
  const after = pairs[index + 1];
  if (!after) return before[to] + (value - before[from]);
  const fraction = (value - before[from]) / (after[from] - before[from]);
  return before[to] + fraction * (after[to] - before[to]);
}
