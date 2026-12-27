/**
 * The files a document brings in with `\input`, as the host sent them:
 *
 *     { id, targets, files: [{ id, source, targets }] }
 *
 * `id` names a file, and `targets` maps each path as written in it to the id of the file it
 * names. The host resolves paths and leaves out files it cannot read, so a path without a
 * target was not found.
 */
export function createInputIndex(payload) {
  const files = new Map();
  if (typeof payload?.id !== "string") return { rootId: null, files };

  files.set(payload.id, { id: payload.id, source: null, targets: payload.targets ?? {} });
  for (const file of Array.isArray(payload.files) ? payload.files : []) {
    if (typeof file?.id === "string" && typeof file.source === "string" && file.id !== payload.id) {
      files.set(file.id, { id: file.id, source: file.source, targets: file.targets ?? {} });
    }
  }
  return { rootId: payload.id, files };
}

/** The file that `path`, written in the file `fromId`, brings in, or null when there is none. */
export function findInput(index, fromId, path) {
  const targets = index.files.get(fromId)?.targets;
  return targets && Object.hasOwn(targets, path) ? index.files.get(targets[path]) ?? null : null;
}

/** A link to `path`, which `\input` takes literally, as LaTeX does. */
export function inputHref(path) {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * Chooses the open file the reader is looking at, for the collapse button: the innermost
 * one that crosses the reading line, otherwise the visible one closest to it.
 */
export function activeInputIndex(rectangles, readingLine, viewportHeight) {
  let containing = -1;
  let closest = -1;
  let closestDistance = Infinity;
  rectangles.forEach(({ top, bottom }, index) => {
    if (bottom <= 0 || top >= viewportHeight || bottom <= top) return;
    if (top <= readingLine && bottom >= readingLine) containing = index;
    const distance = top > readingLine ? top - readingLine : readingLine - bottom;
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = index;
    }
  });
  return containing >= 0 ? containing : closest;
}
