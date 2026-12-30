import assert from "node:assert/strict";
import test from "node:test";
import { listContents } from "../src/contents-plugin.js";
import { createInputIndex } from "../src/inputs.js";
import { readOutline, renderMarkdown } from "../src/renderer.js";

/** The table of contents of `file` as rendered, one entry a line: indentation, title, and its target's text. */
function contentsOf(files, file = "main.md") {
  const targets = Object.fromEntries(Object.keys(files).map((name) => [name, name]));
  const inputs = createInputIndex({
    id: "main.md",
    targets,
    files: Object.entries(files).filter(([id]) => id !== "main.md").map(([id, source]) => ({ id, source, targets })),
  });
  const contents = listContents(file, inputs, (id) => readOutline(files[id]));
  const html = renderMarkdown("\\tableofcontents", { contents });
  const entry =
    /<li class="contents-depth-(\d)[^"]*"><span class="contents-link"[^>]* data-reference-file="([^"]*)" data-reference-entry="(\d+)">(.*?)<\/span><\/li>\n/gsu;
  return [...html.matchAll(entry)].map(([, depth, from, id, title]) => {
    const target = renderMarkdown(files[from], { contents: [] });
    assert.equal(target.split(`data-contents-entry="${id}"`).length, 2, `${from}: ${id}`);
    return `${"  ".repeat(depth)}${title.replace(/<annotation.*?<\/annotation>|<[^>]*>/gsu, "")}${from === file ? "" : ` (${from})`}`;
  });
}

const item = (label, text = "Text.") => `::: note\n**${label}** ${text}\n:::\n`;

test("lists the parts of a book, whose headings are links to other documents", () => {
  assert.deepEqual(
    contentsOf({
      "main.md": [
        "# The book", "\\tableofcontents", "", item("Question."), "## [Part 1. Foundation](01.md)", "",
        "::: note\n- **1.1.** An item in a list.\n:::", "", "## [Part 2. Convolution](02.md)",
      ].join("\n"),
    }),
    ["Part 1. Foundation", "Part 2. Convolution"],
  );
});

test("lists numbered items under the headings around them", () => {
  assert.deepEqual(
    contentsOf({
      "main.md": [
        "# Part 8", item("About this part."), item("8.1. ★ First item."), "## Section", item("8.2. Second item."),
        "### Below", item("8.3. Third"), "## Next", item("8.4. Fourth."),
        "::: theorem\n**Theorem 8.4 (a statement).** Text.\n:::",
      ].join("\n\n"),
    }),
    ["8.1. ★ First item", "Section", "  8.2. Second item", "  Below", "    8.3. Third", "Next", "  8.4. Fourth"],
  );
});

test("goes into files shown in place, not into files folded under a title", () => {
  const files = {
    "main.md": "# Title\n\n# One\n\n\\input{a.md}\n\\input[Proof]{b.md}\n\\input{a.md}\n\n# Two",
    "a.md": "## In place\n\n" + item("1.1. Item.") + "\n\\input{main.md}",
    "b.md": "## Folded",
  };
  assert.deepEqual(contentsOf(files), ["Title", "One", "  In place (a.md)", "    1.1. Item (a.md)", "Two"]);
  assert.deepEqual(contentsOf(files, "b.md"), ["Folded"]);
});

test("shows mathematics and emphasis in a title, without its links, anchors and notes", () => {
  const source = [
    '# <a id="x"></a>On *all* $x$[^1] and [there](#x)', "",
    "::: note\n**2.1. The bound $x<y$ and `code`.** Text.\n:::", "", "# Last", "", "[^1]: Note.",
  ].join("\n");
  const contents = listContents(null, createInputIndex(null), () => readOutline(source));
  const html = renderMarkdown("\\tableofcontents", { contents });
  assert.match(html, />On <em>all<\/em> <span class="math-inline">.*<\/span> and there<\/span>/su);
  assert.match(html, /2\.1\.<\/span> <span class="contents-title">The bound .*<code>code<\/code>/su);
  assert.doesNotMatch(html, /<a |data-reference-file|footnote/u);
});

test("sets numbers apart, marks the headings of a group, and is named in the language of the titles", () => {
  const show = (...lines) => {
    const contents = listContents(null, createInputIndex(null), () => readOutline(lines.join("\n\n")));
    return renderMarkdown("\\tableofcontents", { contents });
  };
  const korean = show("# 4부. 확장", item("4.1. ★ 한계."), "# 부록", "# 2026 plans");
  assert.match(korean, /<div class="contents-heading">목차<\/div>/u);
  assert.match(korean, /contents-group"><span[^>]*><span class="contents-number">4부\.<\/span> <span class="contents-title">확장</u);
  assert.match(korean, /contents-depth-1"><span[^>]*><span class="contents-number">4\.1\.<\/span> <span class="contents-title">★ 한계</u);
  assert.match(korean, /contents-depth-0"><span[^>]*><span class="contents-title">2026 plans</u);
  assert.match(show("# One", "# Two"), /aria-label="Contents">\n<div class="contents-heading">Contents</u);
});

test("reads the command only on a line of its own", () => {
  const isContents = (...lines) => renderMarkdown(lines.join("\n"), { contents: [] }).includes("<nav");
  assert.ok(isContents("Text.", "\\tableofcontents  ", "More."));
  assert.match(renderMarkdown("\\tableofcontents"), /<nav class="contents"[^>]* data-source-start-line="1"/u);
  assert.ok(!isContents("See \\tableofcontents"));
  assert.ok(!isContents("\\tableofcontents[x]"));
  assert.ok(!isContents("```", "\\tableofcontents", "```"));
});

test("marks headings only where a table of contents can lead to them", () => {
  assert.doesNotMatch(renderMarkdown("# Heading"), /data-contents-entry/u);
});
