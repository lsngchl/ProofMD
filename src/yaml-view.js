import { createReferenceFinder, layoutYaml } from "./yaml-layout.js";

// Sections the reader collapsed, kept while the same document re-renders.
let collapsedSections = new Set();

/**
 * Shows YAML source in `container` as a document: the layout of `layoutYaml`, with values
 * rendered by `markdown` (blocks) and `inline` (one line), both returning HTML.
 * `links` maps file names in the text to hrefs the host can open; item ids in the text
 * link to their items. `reload` keeps collapsed sections from the previous render.
 */
export function renderYaml(container, source, { markdown, inline, links, reload }) {
  if (!reload) collapsedSections = new Set();
  const layout = layoutYaml(source);
  const view = { markdown, inline, anchors: new Map() };

  if (layout.error) {
    container.replaceChildren(errorNotice(layout.error), sourceBlock(source));
    return;
  }

  const nodes = [];
  if (layout.title) {
    const heading = htmlElement("h1", "yaml-title", inline(layout.title.text));
    nodes.push(withLines(heading, layout.title.lines));
  }
  layout.documents.forEach((blocks, index) => {
    if (index > 0) nodes.push(element("hr", "yaml-document-separator"));
    for (const block of blocks) {
      nodes.push(block.type === "section" ? section(block, `${index}/${block.key}`, view) : valueBlock(block, view));
    }
  });
  if (!nodes.length) nodes.push(element("p", "yaml-note", "This YAML file is empty."));
  container.replaceChildren(...nodes);

  linkReferences(container, createReferenceFinder({ files: links, ids: layout.ids }), view.anchors);
}

// Blocks -------------------------------------------------------------------------------

function section({ label, value, counts, lines }, key, view) {
  const details = element("details", "yaml-section");
  details.open = !collapsedSections.has(key);
  details.addEventListener("toggle", () => {
    if (details.open) collapsedSections.delete(key);
    else collapsedSections.add(key);
  });

  const summary = element("summary", "yaml-section-summary", element("h2", null, label));
  if (counts.length) summary.append(countBadges(counts));
  withLines(summary, lines && { startLine: lines.startLine, endLine: lines.startLine });
  const content = value.type === "items" ? items(value, view, { showCounts: false }) : valueBlock(value, view);
  details.append(summary, element("div", "yaml-section-content", content));
  return details;
}

/** Any value as a block of its own. */
function valueBlock(value, view) {
  switch (value.type) {
    case "text":
      return withLines(markdownBlock(value.text, view), value.lines);
    case "short":
      return withLines(htmlElement("p", "yaml-line", view.inline(value.text)), value.lines);
    case "values":
      return withLines(element("p", "yaml-line", valueList(value.values, view)), value.lines);
    case "fields":
      return fields(value, view);
    case "items":
      return items(value, view);
    case "list":
      return withLines(
        element("ul", "yaml-list", ...value.entries.map((entry) => element("li", null, valueBlock(entry, view)))),
        value.lines,
      );
    default:
      return withLines(element("p", "yaml-line yaml-empty", "—"), value.lines);
  }
}

/** A value inside a line of text: short ones stay inline, longer ones become blocks. */
function valueContent(value, view) {
  switch (value.type) {
    case "short":
      return htmlElement("span", null, view.inline(value.text));
    case "values":
      return valueList(value.values, view);
    case "empty":
      return element("span", "yaml-empty", "—");
    default:
      return valueBlock(value, view);
  }
}

function fields({ rows }, view) {
  return element(
    "dl",
    "yaml-fields",
    ...rows.map(({ label, value, lines }) => {
      const row = element("div", "yaml-field", element("dt", null, label), element("dd", null, valueContent(value, view)));
      if (!["short", "values", "empty"].includes(value.type)) row.classList.add("is-block");
      return withLines(row, lines);
    }),
  );
}

/** A list of items, below the fields they share; a section shows the counts in its heading instead. */
function items({ common, counts, items: entries }, view, { showCounts = true } = {}) {
  const list = element("div", "yaml-items");
  if (common.length || (showCounts && counts.length)) {
    const shared = element(
      "div",
      "yaml-common",
      ...common.map(({ label, value, lines }) =>
        withLines(element("span", "yaml-common-field", element("span", "yaml-label", label), valueContent(value, view)), lines)),
    );
    if (showCounts && counts.length) shared.append(countBadges(counts));
    list.append(shared);
  }
  for (const entry of entries) list.append(item(entry, view));
  return list;
}

function item({ id, title, badge, meta, body, lines }, view) {
  const article = element("article", "yaml-item");
  if (id !== null && !view.anchors.has(id)) {
    article.id = `yaml-item-${Array.from(id, (character) => character.codePointAt(0).toString(16)).join("-")}`;
    view.anchors.set(id, article.id);
  }

  // Each part of the header carries the source lines of its own field.
  const header = element("header", "yaml-item-header");
  if (title) {
    const titleElement = htmlElement("span", "yaml-item-title", view.inline(title.text));
    // An id names its own item; it is not a reference to it.
    if (title.isId) titleElement.dataset.noReferences = "";
    header.append(withLines(titleElement, title.lines));
  }
  if (badge) header.append(withLines(stateBadge(badge.text), badge.lines));
  for (const { label, value, lines: fieldLines } of meta) {
    header.append(withLines(
      element("span", "yaml-meta", element("span", "yaml-label", label), valueContent(value, view)),
      fieldLines,
    ));
  }
  if (header.childElementCount) article.append(header);
  else withLines(article, lines);

  for (const { label, value, lines: fieldLines } of body) {
    const block = valueBlock(value, view);
    if (!block.dataset.sourceStartLine) withLines(block, fieldLines);
    article.append(label ? element("div", "yaml-item-field", element("p", "yaml-label", label), block) : block);
  }
  return article;
}

function countBadges(counts) {
  return element(
    "span",
    "yaml-counts",
    ...counts.map(({ state, count }) => {
      const badge = stateBadge(state);
      badge.append(` ${count}`);
      return badge;
    }),
  );
}

function stateBadge(state) {
  const badge = element("span", "yaml-badge", state);
  badge.dataset.state = state.trim().toLowerCase();
  return badge;
}

function valueList(values, view) {
  return element("span", "yaml-values", ...values.map((value) => htmlElement("span", "yaml-value", view.inline(value))));
}

function markdownBlock(text, view) {
  const block = htmlElement("div", "yaml-text", view.markdown(text));
  // Markdown line numbers count from the value, not the file; the block carries the file's.
  for (const child of block.querySelectorAll("[data-source-start-line]")) {
    delete child.dataset.sourceStartLine;
    delete child.dataset.sourceEndLine;
  }
  return block;
}

function errorNotice({ message, line }) {
  return element(
    "div",
    "yaml-error",
    element("strong", null, "This YAML file could not be read."),
    element("span", null, line ? `Line ${line}: ${message}` : message),
  );
}

function sourceBlock(source) {
  const block = element("pre", "yaml-source", element("code", null, source));
  return withLines(block, { startLine: 1, endLine: Math.max(1, source.split("\n").length) });
}

// References ---------------------------------------------------------------------------

/** Turns file names and item ids in the rendered text into links. */
function linkReferences(container, find, anchors) {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      // Mathematics, rendered or shown as an error, stays as it is.
      node.parentElement.closest("a, code, pre, .math-inline, .math-display, .katex, [data-no-references]")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  for (const node of textNodes) {
    const found = find(node.data).filter(({ kind, target }) => kind === "file" || anchors.has(target));
    if (!found.length) continue;
    const pieces = [];
    let position = 0;
    for (const { start, end, kind, target } of found) {
      pieces.push(node.data.slice(position, start));
      const link = element("a", kind === "id" ? "yaml-id-link" : "yaml-file-link", node.data.slice(start, end));
      link.setAttribute("href", kind === "id" ? `#${anchors.get(target)}` : target);
      pieces.push(link);
      position = end;
    }
    pieces.push(node.data.slice(position));
    node.replaceWith(...pieces.filter((piece) => piece !== ""));
  }
}

// Elements -----------------------------------------------------------------------------

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

/** An element whose content is HTML from the Markdown renderer, which escapes all source text. */
function htmlElement(tag, className, html) {
  const node = element(tag, className);
  node.innerHTML = html;
  return node;
}

function withLines(node, lines) {
  if (lines) {
    node.dataset.sourceStartLine = String(lines.startLine);
    node.dataset.sourceEndLine = String(lines.endLine);
  }
  return node;
}
