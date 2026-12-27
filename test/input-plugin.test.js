import assert from "node:assert/strict";
import test from "node:test";
import { activeInputIndex, createInputIndex, findInput, inputHref } from "../src/inputs.js";
import { linkKind } from "../src/links.js";
import { renderMarkdown } from "../src/renderer.js";

const render = (...lines) => renderMarkdown(lines.join("\n"));
const frames = (html) => [...html.matchAll(/<(\w+) class="input-file" data-input-path="([^"]*)"/gu)]
  .map((match) => `${match[1]}:${match[2]}`);

test("frames a file with a title to open and a file without one in place", () => {
  const html = render(
    "\\input[**Proof** of $x^2 \\ge 0$]{proofs/square.md}",
    "\\input{sections/setup.md}",
  );
  assert.deepEqual(frames(html), ["details:proofs/square.md", "div:sections/setup.md"]);
  assert.match(html, /<summary><strong>Proof<\/strong> of <span class="math-inline">.*<\/summary>\s*<\/details>/su);
  assert.match(html, /data-source-start-line="2" data-source-end-line="2"/u);
});

test("reads brackets in the title, spaces, and names as they are written", () => {
  assert.deepEqual(frames(render("\\input[The case $[0,1]$]{a.md}")), ["details:a.md"]);
  assert.deepEqual(frames(render("  \\input [Title] { my notes.md }  ")), ["details:my notes.md"]);
  assert.deepEqual(frames(render("\\input[]{a.md}")), ["div:a.md"]);
  assert.deepEqual(frames(render('\\input{a"b&c.md}')), ["div:a&quot;b&amp;c.md"]);
});

test("ends a paragraph and stands inside lists and statement blocks", () => {
  const html = render("Text.", "\\input{a.md}", "More.", "", "- item", "", "  \\input{b.md}", "", "::: theorem", "\\input{c.md}", ":::");
  assert.deepEqual(frames(html), ["div:a.md", "div:b.md", "div:c.md"]);
  assert.match(html, /<p[^>]*>Text\.<\/p>/u);
  assert.match(html, /<p[^>]*>More\.<\/p>/u);
});

test("leaves other text alone", () => {
  for (const line of [
    "See \\input{a.md}.", "\\input{a.md} and more", "\\input", "\\input{}", "\\inputs{a.md}", "\\\\input{a.md}",
    "    \\input{a.md}", "`\\input{a.md}`",
  ]) {
    assert.deepEqual(frames(render(line)), [], line);
  }
  assert.deepEqual(frames(render("```", "\\input{a.md}", "```")), []);
  assert.deepEqual(frames(render("$$", "\\input{a.md}", "$$")), []);
});

test("finds files through the paths written in each file", () => {
  const index = createInputIndex({
    id: "main.md",
    targets: { "parts/a.md": "parts/A.md" },
    files: [
      { id: "parts/A.md", source: "A", targets: { "b.md": "parts/b.md", "../main.md": "main.md" } },
      { id: "parts/b.md", source: "", targets: {} },
    ],
  });
  assert.equal(index.rootId, "main.md");
  assert.equal(findInput(index, "main.md", "parts/a.md").source, "A");
  assert.equal(findInput(index, "parts/A.md", "b.md").source, "");
  assert.equal(findInput(index, "parts/A.md", "../main.md").id, "main.md");
  assert.equal(findInput(index, "main.md", "b.md"), null);
  assert.equal(findInput(index, "main.md", "constructor"), null);
  assert.equal(findInput(createInputIndex(null), null, "a.md"), null);
});

test("links to a file by its literal name", () => {
  assert.equal(inputHref("../my notes/50% #1.md"), "../my%20notes/50%25%20%231.md");
  assert.equal(linkKind(inputHref("../my notes/50% #1.md")), "document");
});

test("keeps footnote anchors unique when a file is shown twice", () => {
  const source = "Text[^note].\n\n[^note]: Detail.";
  const ids = [1, 2].map((instanceId) =>
    renderMarkdown(source, { documentId: "parts/a.md", instanceId }).match(/id="(fnref-[^"]+)"/u)[1]);
  assert.notEqual(ids[0], ids[1]);
});

test("collapses the innermost open file at the reading line, or the nearest visible one", () => {
  assert.equal(activeInputIndex([
    { top: 80, bottom: 900 },
    { top: 220, bottom: 720 },
    { top: 760, bottom: 980 },
  ], 360, 800), 1);
  assert.equal(activeInputIndex([
    { top: 40, bottom: 120 },
    { top: 500, bottom: 650 },
    { top: 900, bottom: 980 },
  ], 340, 800), 1);
  assert.equal(activeInputIndex([{ top: -300, bottom: -10 }], 340, 800), -1);
  assert.equal(activeInputIndex([], 340, 800), -1);
});
