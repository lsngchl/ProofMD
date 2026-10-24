/** Whether a document's file name marks it as YAML, which is laid out instead of rendered as Markdown. */
export function isYamlName(name) {
  return typeof name === "string" && /\.ya?ml$/iu.test(name);
}

/**
 * Classifies a rendered link's href:
 * - "fragment": a target in the same document
 * - "document": a relative Markdown or YAML file the host opens in this window
 * - "external": a web or mail address the system opens
 * - "other": anything ProofMD cannot open
 */
export function linkKind(href) {
  if (typeof href !== "string" || !href) return "other";
  if (href.startsWith("#")) return "fragment";
  if (/^(?:https?|mailto):/iu.test(href)) return "external";
  if (/^[a-z][a-z\d+.-]*:/iu.test(href) || href.startsWith("/") || href.startsWith("\\")) {
    return "other";
  }

  const path = href.split(/[?#]/u, 1)[0];
  try {
    return /\.(?:md|markdown|ya?ml)$/iu.test(decodeURIComponent(path)) ? "document" : "other";
  } catch {
    return "other";
  }
}
