import { findInput } from "./inputs.js";
import {
  createReferenceFinder, findReferences, FORMULA, formulaName, formulaTags, labelNames, NAMED, parseLabel,
} from "./references.js";

const FORMULAS = new Set(["proofmd_math_inline", "proofmd_math_display_inline", "proofmd_math_block"]);
// Emphasis shows nothing itself, so "**Theorem** 2.6" reads as one reference.
const INVISIBLE = new Set(["strong_open", "strong_close", "em_open", "em_close", "s_open", "s_close"]);

/**
 * Links references by number to the statements, items and formulas with that label.
 *
 * Every statement block, list item and formula with a label gets `data-label`, a number that
 * is the same each time the same text is rendered. With `env.outline`, the labels and the files
 * brought in are listed there. With `env.findReference`, references with a target are
 * wrapped in elements that name the target's file and `data-label`, or for a statement of
 * another document (see work.js) that document and the reference itself.
 */
export function referencePlugin(markdown) {
  markdown.core.ruler.push("proofmd_references", (state) => {
    const { outline, findReference } = state.env ?? {};
    if (!outline && !findReference) return;
    const labels = readLabels(state.tokens);
    if (outline) {
      outline.labels = labels.map(({ id, names, secondary }) => ({ id, names, secondary }));
      outline.inputs = state.tokens
        .filter((token) => token.type === "proofmd_input_open")
        .map((token) => token.attrGet("data-input-path"));
    }
    if (findReference) linkReferences(state, labels, findReference);
  });
}

function readLabels(tokens) {
  const labels = [];
  const add = (token, names, more) => {
    const id = String(labels.length);
    token.attrSet("data-label", id);
    labels.push({ id, names, secondary: false, ...more });
  };

  tokens.forEach((token, index) => {
    if (token.type === "proofmd_fenced_div_open" || token.type === "list_item_open") {
      let first = index + 1;
      while (tokens[first]?.type === "proofmd_anchor") first += 1;
      const inline = tokens[first]?.type === "paragraph_open" ? tokens[first + 1] : null;
      const label = inline ? parseLabel(boldStart(inline)) : null;
      if (!label) return;
      const inList = token.type === "list_item_open";
      add(token, labelNames(label, inList ? null : token.meta.type), {
        secondary: inList,
        inline,
        end: label.end,
      });
    }
    for (const part of token.type === "inline" ? token.children : [token]) {
      if (!FORMULAS.has(part.type)) continue;
      const tags = formulaTags(part.content);
      if (tags.length) add(part, tags.map(formulaName));
    }
  });
  return labels;
}

/** The bold text the inline token of a paragraph starts with, up to its first formula. */
export function boldStart({ children }) {
  let index = 0;
  while (children[index]?.type === "proofmd_anchor" || (children[index]?.type === "text" && !children[index].content)) {
    index += 1;
  }
  if (children[index]?.type !== "strong_open") return "";
  let text = "";
  for (index += 1; children[index]?.type === "text"; index += 1) text += children[index].content;
  return children[index]?.type === "strong_close" ? text : `${text}${FORMULA}`;
}

function linkReferences(state, labels, findReference) {
  const labelOf = new Map(labels.filter(({ inline }) => inline).map((label) => [label.inline, label]));
  state.tokens.forEach((token, index) => {
    // The title of a file brought in is the button that opens it.
    if (token.type !== "inline" || state.tokens[index - 1]?.type === "proofmd_input_title_open") return;
    const { text, pieces } = visibleText(token.children);
    const own = labelOf.get(token);
    const inHeading = state.tokens[index - 1]?.type === "heading_open";

    const links = new Map();
    for (const reference of findReferences(text)) {
      if (inHeading && reference.start === 0) continue;
      const target = findReference(reference);
      if (!target || (own && own.id === target.id && target.isHere && reference.end <= own.end)) continue;
      const piece = pieces.find(({ start, end }) => start <= reference.numberStart && reference.end <= end);
      if (!piece) continue;
      if (!links.has(piece.child)) links.set(piece.child, []);
      links.get(piece.child).push({
        start: (reference.start >= piece.start ? reference.start : reference.numberStart) - piece.start,
        end: reference.end - piece.start,
        target,
      });
    }
    if (links.size) {
      token.children = token.children.flatMap((child) =>
        links.has(child) ? splitText(state, child, links.get(child)) : child);
    }
  });
}

/** An inline token's text as the reader sees it, and which text token each piece comes from. */
function visibleText(children) {
  let text = "";
  let linkLevel = 0;
  const pieces = [];
  for (const child of children) {
    if (child.type === "link_open") {
      linkLevel += 1;
      if (linkLevel === 1) text += NAMED;
    } else if (child.type === "link_close") {
      linkLevel -= 1;
    } else if (linkLevel > 0 || INVISIBLE.has(child.type)) {
      continue;
    } else if (child.type === "text") {
      pieces.push({ child, start: text.length, end: text.length + child.content.length });
      text += child.content;
    } else if (child.type === "softbreak" || child.type === "hardbreak") {
      text += "\n";
    } else if (child.type !== "proofmd_anchor") {
      text += child.type === "code_inline" ? NAMED : FORMULA;
    }
  }
  return { text, pieces };
}

function splitText(state, token, links) {
  const parts = [];
  const text = (from, to) => {
    if (from === to) return;
    const part = new state.Token("text", "", 0);
    part.content = token.content.slice(from, to);
    part.level = token.level;
    parts.push(part);
  };
  let position = 0;
  for (const { start, end, target } of links) {
    text(position, start);
    // Not an <a>: dragging one moves the link instead of selecting its text, and copied text
    // would carry an address that means nothing outside the viewer.
    const open = new state.Token("proofmd_reference_open", "span", 1);
    open.attrSet("class", "reference");
    open.attrSet("role", "link");
    open.attrSet("tabindex", "0");
    if (target.document) {
      // The other document may change while this one is shown, so its labels are looked up again.
      open.attrSet("data-reference-document", target.document);
      if (target.kind) open.attrSet("data-reference-kind", target.kind);
      open.attrSet("data-reference-number", target.number);
    } else {
      if (target.file !== null) open.attrSet("data-reference-file", target.file);
      open.attrSet("data-reference-label", target.id);
    }
    parts.push(open);
    text(start, end);
    parts.push(new state.Token("proofmd_reference_close", "span", -1));
    position = end;
  }
  text(position, token.content.length);
  return parts;
}

/**
 * Connects the references of a document with the labels in all of its files.
 *
 * `source` is the document's text and `inputs` its files (see inputs.js); `readOutline(text, file)`
 * gives the `{ labels, inputs }` of a file's text. Returns the `labels` of all files; `find(reference, file)`,
 * the labels a reference written in a file may name; `finder(file)`, the `findReference` for rendering
 * a file; and `route(file)`: which of the files brought in to open, one inside the other,
 * to reach a file, by their position in the file around them.
 */
export function connectReferences(source, inputs, readOutline) {
  const { rootId } = inputs;
  const routes = new Map([[rootId, []]]);
  const labels = [];
  const queue = [{ file: rootId, text: source }];
  for (const { file, text } of queue) {
    const outline = readOutline(text, file);
    for (const label of outline.labels) labels.push({ ...label, file });
    outline.inputs.forEach((path, position) => {
      const brought = findInput(inputs, file, path);
      if (!brought || routes.has(brought.id)) return;
      routes.set(brought.id, [...routes.get(file), position]);
      queue.push({ file: brought.id, text: brought.source });
    });
  }

  const find = createReferenceFinder(labels);
  return {
    labels,
    find,
    finder: (file) => (reference) => {
      const [target, other] = find(reference, file);
      return target && !other ? { file: target.file, id: target.id, isHere: target.file === file } : null;
    },
    route: (file) => routes.get(file) ?? null,
  };
}
