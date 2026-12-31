/**
 * Picks the rendered block to scroll to for a remembered source line: the block whose
 * source range contains the line, otherwise the block starting closest to it.
 * Each candidate is `{ range: { startLine, endLine }, ... }`.
 */
export function chooseAnchor(candidates, sourceLine) {
  let closest = null;
  for (const candidate of candidates) {
    const { startLine, endLine } = candidate.range;
    if (startLine <= sourceLine && endLine >= sourceLine) return candidate;
    if (!closest ||
        Math.abs(startLine - sourceLine) < Math.abs(closest.range.startLine - sourceLine)) {
      closest = candidate;
    }
  }
  return closest;
}

const POPUP_GAP = 14;
const POPUP_SHARE = 0.5;
const POPUP_MINIMUM = 160;
const POPUP_ENOUGH = 260;

/**
 * Where to show a bubble of the natural height `height` for the line `target`, between the edges `top`
 * and `bottom` of the visible area: above the line, over text that has been read, unless the room there
 * is short and there is more below. It takes at most half of the area and scrolls beyond that.
 */
export function placePopup({ target, height, top, bottom }) {
  const above = target.top - top - POPUP_GAP;
  const below = bottom - target.bottom - POPUP_GAP;
  const wanted = Math.min(height, (bottom - top) * POPUP_SHARE);
  const isAbove = above >= Math.min(wanted, POPUP_ENOUGH) || above >= below;
  return { isAbove, maxHeight: Math.max(POPUP_MINIMUM, Math.min(wanted, isAbove ? above : below)) };
}
