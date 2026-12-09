/** Statement types laid out like a paper's theorem environments. */
export const FORMAL_TYPES = new Set(["definition", "lemma", "proposition", "theorem", "corollary", "conjecture"]);
/** Statement types laid out as commentary around them. */
export const COMMENTARY_TYPES = new Set(["remark", "note", "example", "question"]);

// `::: theorem`, `::: {.theorem}`, optionally followed by more colons, as in Pandoc.
const OPENER = /^:{3,}[\t ]*(?:([A-Za-z][\w-]*)|\{[\t ]*\.([A-Za-z][\w-]*)[\t ]*\})[\t ]*:*[\t ]*$/u;
// A fence without a type always closes the innermost open block, as in Pandoc.
const CLOSER = /^:{3,}[\t ]*$/u;
const CODE_FENCE = /^(`{3,}|~{3,})/u;

/**
 * Pandoc fenced divs as typed statement blocks:
 *
 *     ::: theorem
 *     **Theorem A.** ...
 *     :::
 *
 * The content is ordinary Markdown. A block without its closing line runs to the end
 * of the document (or of the list item or quote that contains it) and says so.
 */
export function fencedDivPlugin(markdown) {
  markdown.block.ruler.before("fence", "proofmd_fenced_div", fencedDivRule, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  markdown.renderer.rules.proofmd_fenced_div_open = (tokens, index, _options, _env, renderer) => {
    const token = tokens[index];
    const notice = token.meta.kind === "unknown"
      ? `<p class="statement-notice">Unknown block type “${markdown.utils.escapeHtml(token.meta.type)}”</p>\n`
      : "";
    return `<div${renderer.renderAttrs(token)}>\n${notice}`;
  };
  markdown.renderer.rules.proofmd_fenced_div_close = (tokens, index) => {
    const notice = tokens[index].meta.unclosed
      ? '<p class="statement-notice">This block has no closing <code>:::</code> line.</p>\n'
      : "";
    return `${notice}</div>\n`;
  };
}

function lineText(state, line) {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
}

function statementKind(type) {
  if (FORMAL_TYPES.has(type)) return "formal";
  if (COMMENTARY_TYPES.has(type)) return "commentary";
  return "unknown";
}

function fencedDivRule(state, startLine, endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const opener = OPENER.exec(lineText(state, startLine));
  if (!opener) return false;
  if (silent) return true;

  const type = (opener[1] ?? opener[2]).toLowerCase();
  const kind = statementKind(type);
  const { line: closeLine, closed } = findClosingLine(state, startLine + 1, endLine);

  const open = state.push("proofmd_fenced_div_open", "div", 1);
  open.block = true;
  open.markup = ":::";
  open.info = type;
  open.map = [startLine, closed ? closeLine + 1 : closeLine];
  open.meta = { type, kind };
  // The type is not a class name, so a type such as `notice` cannot take another class's style.
  open.attrSet("class", `statement statement-${kind}`);
  open.attrSet("data-statement-type", type);

  const parentType = state.parentType;
  const lineMax = state.lineMax;
  state.parentType = "proofmd_fenced_div";
  state.lineMax = closeLine;
  state.md.block.tokenize(state, startLine + 1, closeLine);
  state.parentType = parentType;
  state.lineMax = lineMax;

  const close = state.push("proofmd_fenced_div_close", "div", -1);
  close.block = true;
  close.markup = ":::";
  close.meta = { unclosed: !closed };
  state.line = closed ? closeLine + 1 : closeLine;
  return true;
}

/**
 * The line that closes the block opened just before `fromLine`. Nested blocks are
 * counted, and fences inside fenced code do not count.
 */
function findClosingLine(state, fromLine, endLine) {
  let depth = 0;
  let codeFence = null;
  for (let line = fromLine; line < endLine; line += 1) {
    const text = lineText(state, line);
    // A less indented line ends the list item that holds the block.
    if (text && state.sCount[line] < state.blkIndent) return { line, closed: false };
    if (state.sCount[line] - state.blkIndent >= 4) continue;

    const fence = CODE_FENCE.exec(text)?.[1];
    if (codeFence) {
      if (fence && fence[0] === codeFence[0] && fence.length >= codeFence.length && !text.slice(fence.length).trim()) {
        codeFence = null;
      }
      continue;
    }
    if (fence) {
      codeFence = fence;
    } else if (OPENER.test(text)) {
      depth += 1;
    } else if (CLOSER.test(text)) {
      if (depth === 0) return { line, closed: true };
      depth -= 1;
    }
  }
  return { line: endLine, closed: false };
}
