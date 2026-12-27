// `\input{file.md}` or `\input[title]{file.md}`, alone on its line. The title may itself
// contain brackets, as in `\input[The case $[0,1]$]{file.md}`.
const INPUT = /^\\input[\t ]*(?:\[(.*)\][\t ]*)?\{([^{}]+)\}[\t ]*$/u;

/**
 * Brings another Markdown file into the document, as LaTeX's `\input` does:
 *
 *     \input{sections/setup.md}
 *     \input[Proof of Lemma 2]{proofs/lemma-2.md}
 *
 * Without a title the file is shown in place. With one, only the title shows until it is
 * clicked. This plugin renders the frame; the viewer fills in the file (see document-view.js).
 */
export function inputPlugin(markdown) {
  markdown.block.ruler.before("fence", "proofmd_input", inputRule, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
}

function inputRule(state, startLine, _endLine, silent) {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  const line = state.src.slice(state.bMarks[startLine] + state.tShift[startLine], state.eMarks[startLine]);
  const match = INPUT.exec(line);
  const path = match?.[2].trim();
  if (!path) return false;
  if (silent) return true;

  const title = match[1]?.trim();
  const tag = title ? "details" : "div";
  const open = state.push("proofmd_input_open", tag, 1);
  open.block = true;
  open.map = [startLine, startLine + 1];
  open.attrSet("class", "input-file");
  open.attrSet("data-input-path", path);

  if (title) {
    state.push("proofmd_input_title_open", "summary", 1);
    const inline = state.push("inline", "", 0);
    inline.content = title;
    inline.map = [startLine, startLine + 1];
    inline.children = [];
    state.push("proofmd_input_title_close", "summary", -1);
  }

  state.push("proofmd_input_close", tag, -1).block = true;
  state.line = startLine + 1;
  return true;
}
