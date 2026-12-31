/**
 * Finds documents in a saved HTML page (see saved-page-host.js). Every document has a `path` relative to
 * the folder of the one the page was saved from, with `/` between its parts.
 */

/** Joins a relative path to the folder of `fromPath`; null when it leaves the top folder. */
function joinPath(fromPath, relative) {
  const parts = fromPath.split("/").slice(0, -1);
  for (const part of relative.split("/")) {
    if (part === "" || part === ".") continue;
    if (part !== "..") parts.push(part);
    else if (parts.length > 0) parts.pop();
    else return null;
  }
  return parts.join("/");
}

/**
 * The document that `href` opens, and the anchor in it, or null when it is not in the page. The link
 * is written in the document `openPath`, or in the file `sourceDocument` that this document brings
 * in, named relative to it.
 */
export function findSavedDocument(documents, openPath, sourceDocument, href) {
  const [target, ...fragments] = href.split("#");
  let relative;
  let fragment = null;
  try {
    relative = decodeURIComponent(target.split("?", 1)[0]);
    fragment = decodeURIComponent(fragments.join("#")) || null;
  } catch {
    return null;
  }

  const fromPath = sourceDocument ? joinPath(openPath, sourceDocument) : openPath;
  const path = fromPath === null ? null : joinPath(fromPath, relative);
  // Windows finds a file however its name is capitalized, so the page does too.
  const document = path && documents.find((candidate) => candidate.path.toLowerCase() === path.toLowerCase());
  return document ? { document, fragment } : null;
}

/** The other documents of the work of `document` that the page holds, as the app sends them (see work.js). */
export function relatedDocuments(documents, document) {
  return (document.related ?? [])
    .map((path) => documents.find((candidate) => candidate.path === path))
    .filter(Boolean)
    .map(({ name, source, inputs }) => ({ name, source, inputs }));
}
