import { findInput } from "./inputs.js";
import { boldStart } from "./reference-plugin.js";
import { parseLabel } from "./references.js";

const COMMAND = /^\\tableofcontents[\t ]*$/u;
// What a title shows in the text but not in a list of titles, where it would be a second copy.
const LEFT_OUT = new Set(["link_open", "link_close", "footnote_ref", "proofmd_anchor"]);

/**
 * A line `\tableofcontents` lists the document's headings and numbered items, as in LaTeX. An
 * item is a statement block whose label starts with its number, such as `**2.7. Title.**`.
 *
 * Every heading and item gets `data-contents-entry`, a number that is the same each time the same
 * text is rendered. With `env.outline`, they are listed there, with the files brought in
 * among them; with `env.contents`, made by `listContents`, the lines show that list.
 */
export function contentsPlugin(markdown) {
  markdown.block.ruler.before("fence", "proofmd_contents", contentsRule, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  markdown.core.ruler.push("proofmd_contents_entries", (state) => {
    const { outline, contents } = state.env ?? {};
    if (!outline && !contents) return;
    const entries = readEntries(state.tokens);
    if (outline) outline.entries = entries;
  });
  markdown.renderer.rules.proofmd_contents = (tokens, index, options, env, renderer) => {
    const contents = env.contents ?? [];
    const items = contents.map(({ file, id, depth, title }, position) => {
      const fileAttribute = file === null ? "" : ` data-reference-file="${markdown.utils.escapeHtml(file)}"`;
      const isGroup = contents[position + 1]?.depth > depth;
      const { number, rest } = splitNumber(title);
      return `<li class="contents-depth-${Math.min(depth, 3)}${isGroup ? " contents-group" : ""}">` +
        `<span class="contents-link" role="link" tabindex="0"${fileAttribute} data-reference-entry="${id}">` +
        (number ? `<span class="contents-number">${markdown.utils.escapeHtml(number)}</span> ` : "") +
        `<span class="contents-title">${renderer.renderInline(rest, options, env)}</span></span></li>\n`;
    });
    // Named in the language of the titles.
    const name = contents.some(({ title }) => title.some(({ content }) => /\p{Script=Hangul}/u.test(content)))
      ? "목차"
      : "Contents";
    const list = items.length ? `<ul>\n${items.join("")}</ul>` : "<p>There is nothing to list yet.</p>";
    return `<nav${renderer.renderAttrs(tokens[index])} aria-label="${name}">\n` +
      `<div class="contents-heading">${name}</div>\n${list}\n</nav>\n`;
  };
}

function contentsRule(state, startLine, _endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (!COMMAND.test(state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]))) {
    return false;
  }
  if (silent) return true;
  const token = state.push("proofmd_contents", "nav", 0);
  token.block = true;
  token.map = [startLine, startLine + 1];
  token.attrSet("class", "contents");
  state.line = startLine + 1;
  return true;
}

/**
 * The headings `{ id, level, title }`, items `{ id, title }`, and files shown in place `{ input }`
 * of a text in order. What stands inside another block belongs to that block and is left out.
 */
function readEntries(tokens) {
  const entries = [];
  let id = 0;
  const add = (token, entry) => {
    token.attrSet("data-contents-entry", String(id));
    entries.push({ id: String(id), ...entry });
    id += 1;
  };
  tokens.forEach((token, index) => {
    if (token.level !== 0) return;
    if (token.type === "heading_open") {
      add(token, { level: Number(token.tag.slice(1)), title: titleTokens(tokens[index + 1].children) });
    } else if (token.type === "proofmd_input_open" && token.tag === "div") {
      entries.push({ input: token.attrGet("data-input-path") });
    } else if (token.type === "proofmd_fenced_div_open" && tokens[index + 1]?.type === "paragraph_open") {
      const { children } = tokens[index + 2];
      if (parseLabel(boldStart(tokens[index + 2]))?.isItem) add(token, { title: titleTokens(boldTokens(children)) });
    }
  });
  return entries;
}

/** The tokens inside the first bold text. */
function boldTokens(children) {
  const start = children.findIndex(({ type }) => type === "strong_open");
  let depth = 0;
  const end = children.findIndex(({ type }, index) => {
    if (index < start) return false;
    if (type === "strong_open") depth += 1;
    if (type === "strong_close") depth -= 1;
    return depth === 0;
  });
  return children.slice(start + 1, end);
}

function titleTokens(children) {
  const title = children.filter(({ type }) => !LEFT_OUT.has(type));
  const last = title.at(-1);
  // The full stop separates a label from the text after it.
  if (last?.type === "text" && /[^.]\.\s*$/u.test(last.content)) {
    title[title.length - 1] = withContent(last, last.content.replace(/\.\s*$/u, ""));
  }
  return title;
}

/** Takes the number off the front of a title: "2.7. Title", "3. Title", or "4부. Title". */
function splitNumber(title) {
  const [first, ...others] = title;
  const match = first?.type === "text" ? /^\s*((?:[A-Z]\.)?\d+(?:\.\d+)*(?:[부장절]\.?|\.))\s+/u.exec(first.content) : null;
  if (!match) return { number: null, rest: title };
  return { number: match[1], rest: [withContent(first, first.content.slice(match[0].length)), ...others] };
}

function withContent(token, content) {
  return Object.assign(Object.create(Object.getPrototypeOf(token)), token, { content });
}

/**
 * The table of contents of the file `file`: `{ file, id, depth, title }` for each heading and
 * item in it and in the files it shows in place. A file that folds under a title is left out, and
 * so is the title of `file` itself, a heading of level 1 that comes first and is the only one.
 * `outlineOf(file)` gives a file's outline.
 */
export function listContents(file, inputs, outlineOf) {
  const contents = [];
  const visited = new Set();
  let above = [];
  const own = outlineOf(file).entries;
  const titleId = own[0]?.level === 1 && own.filter(({ level }) => level === 1).length === 1 ? own[0].id : null;

  const visit = (from) => {
    visited.add(from);
    for (const entry of outlineOf(from).entries) {
      if (from === file && entry.id === titleId) continue;
      if (entry.input !== undefined) {
        const brought = findInput(inputs, from, entry.input);
        if (brought && !visited.has(brought.id)) visit(brought.id);
        continue;
      }
      if (entry.level) above = above.filter((level) => level < entry.level);
      contents.push({ file: from, id: entry.id, depth: above.length, title: entry.title });
      if (entry.level) above.push(entry.level);
    }
  };
  visit(file);
  return contents;
}
