import MarkdownIt from "markdown-it";
import katex from "katex";
import footnotePlugin from "markdown-it-footnote";
import { anchorPlugin, scopedAnchorId } from "./anchor-plugin.js";
import { commentPlugin } from "./comment-plugin.js";
import { contentsPlugin } from "./contents-plugin.js";
import { fencedDivPlugin } from "./fenced-div-plugin.js";
import { inputPlugin } from "./input-plugin.js";
import { macroDefinitions } from "./macros.js";
import { mathPlugin } from "./math-plugin.js";
import { referencePlugin } from "./reference-plugin.js";
import { sourceMapPlugin } from "./source-map-plugin.js";

const markdown = new MarkdownIt({ html: false, linkify: true })
  .use(mathPlugin, { engine: katex, katexOptions: { strict: false } })
  .use(footnotePlugin)
  .use(anchorPlugin)
  .use(commentPlugin)
  .use(fencedDivPlugin)
  .use(inputPlugin)
  .use(sourceMapPlugin)
  .use(fileNamePlugin)
  .use(referencePlugin)
  .use(contentsPlugin);

/**
 * Keeps a bare file name such as `notes.md` as text. `.md` is also a web domain, so
 * linkify would otherwise make it a link to http://notes.md.
 */
function fileNamePlugin(md) {
  md.core.ruler.after("linkify", "proofmd_file_names", (state) => {
    for (const block of state.tokens) {
      if (block.type !== "inline" || !block.children) continue;
      const children = [];
      for (let index = 0; index < block.children.length; index++) {
        const [open, text, close] = block.children.slice(index, index + 3);
        if (open.type === "link_open" && open.markup === "linkify" &&
            text?.type === "text" && close?.type === "link_close" &&
            open.attrGet("href") === md.normalizeLink(`http://${text.content}`) && /\.md$/iu.test(text.content)) {
          children.push(text);
          index += 2;
        } else {
          children.push(open);
        }
      }
      block.children = children;
    }
  });
}

// Footnote and anchor ids embed this value unescaped, so it must stay attribute-safe:
// hex code points of the document id, plus a counter that differs for every render.
function renderDocumentId(documentId, instanceId) {
  const encoded = typeof documentId === "string" && documentId
    ? Array.from(documentId, (character) => character.codePointAt(0).toString(16)).join("-")
    : "document";
  return Number.isSafeInteger(instanceId) && instanceId >= 0 ? `${encoded}--${instanceId}` : encoded;
}

/**
 * Renders Markdown. `macros` comes from `compileMacros`; each render gets its own copy,
 * so a `\newcommand` in the document applies to the rest of that document only. References by
 * number are links where `findReference` finds their target (see reference-plugin.js), and
 * `\tableofcontents` shows `contents` (see contents-plugin.js).
 */
export function renderMarkdown(source, { documentId, instanceId, macros, findReference, contents } = {}) {
  return markdown.render(source, {
    docId: renderDocumentId(documentId, instanceId),
    macros: { ...macros },
    findReference,
    contents,
  });
}

/** The labels, headings and items of a Markdown text and the files it brings in, without rendering it. */
export function readOutline(source) {
  const outline = {};
  markdown.parse(source, { outline });
  return outline;
}

/** The element id of the first anchor `id` in the render made with these options. */
export function anchorElementId(id, { documentId, instanceId } = {}) {
  return scopedAnchorId(renderDocumentId(documentId, instanceId), id);
}

/** Renders one line of Markdown without a surrounding paragraph, for titles and short values. */
export function renderMarkdownInline(source, { documentId, instanceId, macros } = {}) {
  return markdown.renderInline(source, {
    docId: renderDocumentId(documentId, instanceId),
    macros: { ...macros },
  });
}

/** KaTeX macros from the definitions in LaTeX preamble text; definitions KaTeX rejects are skipped. */
export function compileMacros(preamble) {
  const macros = {};
  for (const definition of macroDefinitions(preamble)) {
    try {
      katex.renderToString(definition, { macros, globalGroup: true, strict: false, throwOnError: true });
    } catch {
      // A definition KaTeX cannot evaluate leaves the others in effect.
    }
  }
  return macros;
}
