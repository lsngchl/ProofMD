const MATH = ".math-inline, .math-display";
const LINE_BREAKERS = "p, li, tr, pre, br, div, summary, h1, h2, h3, h4, h5, h6";

/**
 * What the reader has selected in the rendered document: `{ text, parts }`, or null without
 * a selection in `preview`. Each part names a file, by the id the host gave it (null for the
 * open document), and the source lines of the blocks the selection touches there. `text` is
 * the selected text with formulas as their LaTeX source; a formula counts as a whole.
 */
export function readSelection(preview) {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const selected = selection.getRangeAt(0);
  if (!selected.intersectsNode(preview)) return null;

  const range = withinPreview(selected, preview);
  coverFormulas(range);
  const lines = [];
  for (const node of textNodes(range)) {
    const block = node.parentElement.closest("[data-source-start-line][data-source-end-line]");
    if (!block || !preview.contains(block)) continue;
    lines.push({
      file: block.closest(".input-content")?.dataset.inputFile ?? null,
      startLine: Number(block.dataset.sourceStartLine),
      endLine: Number(block.dataset.sourceEndLine),
    });
  }
  const text = selectedText(range);
  return lines.length && text ? { text, parts: mergeLines(lines) } : null;
}

/** Joins the line ranges of blocks read in order, as long as they stay in one file. */
export function mergeLines(ranges) {
  const parts = [];
  for (const { file, startLine, endLine } of ranges) {
    const last = parts.at(-1);
    if (last?.file === file) {
      last.startLine = Math.min(last.startLine, startLine);
      last.endLine = Math.max(last.endLine, endLine);
    } else {
      parts.push({ file, startLine, endLine });
    }
  }
  return parts;
}

/** Gives text put together from blocks one line for each, without stray spaces. */
export function tidyText(text) {
  return text
    .split("\n")
    .map((line) => line.replace(/[\t \u00a0]+/gu, " ").trim())
    .filter(Boolean)
    .join("\n");
}

function withinPreview(selected, preview) {
  const range = selected.cloneRange();
  if (!preview.contains(range.startContainer)) range.setStart(preview, 0);
  if (!preview.contains(range.endContainer)) range.setEnd(preview, preview.childNodes.length);
  return range;
}

function coverFormulas(range) {
  const formulaAt = (node) => (node instanceof Element ? node : node.parentElement)?.closest(MATH);
  const first = formulaAt(range.startContainer);
  const last = formulaAt(range.endContainer);
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
}

/** The text nodes with a selected character that is not a space. */
function* textNodes(range) {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) {
    if (root.data.slice(range.startOffset, range.endOffset).trim()) yield root;
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.data.length;
    if (node.data.slice(start, end).trim()) yield node;
  }
}

function selectedText(range) {
  const content = document.createElement("div");
  content.append(range.cloneContents());
  for (const formula of content.querySelectorAll(MATH)) {
    const source = formula.querySelector('annotation[encoding="application/x-tex"]')?.textContent.trim();
    // An expression KaTeX cannot read is shown as its source already.
    if (!source) continue;
    formula.replaceWith(formula.matches(".math-display") ? `\n$$${source}$$\n` : `$${source}$`);
  }
  for (const element of content.querySelectorAll(LINE_BREAKERS)) element.after("\n");
  // Cells of a table row stay on its line.
  for (const cell of content.querySelectorAll("td + td, th + th")) cell.before(" | ");
  return tidyText(content.textContent);
}
