import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdown } from "../src/renderer.js";

const render = (lines) => renderMarkdown(Array.isArray(lines) ? lines.join("\n") : lines);
const count = (html, pattern) => (html.match(pattern) ?? []).length;
const statements = (html) => [...html.matchAll(/<div class="statement statement-(\w+)" data-statement-type="([\w-]+)"/gu)]
  .map((match) => `${match[2]}:${match[1]}`);

test("renders a typed block around ordinary Markdown", () => {
  const html = render([
    "::: theorem",
    "**Theorem A (convolution).** The set $\\mathcal U$ is universal.",
    ":::",
  ]);
  assert.deepEqual(statements(html), ["theorem:formal"]);
  assert.match(html, /<p[^>]*><strong>Theorem A \(convolution\)\.<\/strong> The set <span class="math-inline">/u);
  assert.doesNotMatch(html, /:::/u);
});

test("sorts the known types into theorem-like and commentary blocks, ignoring case", () => {
  const types = [
    "definition", "lemma", "proposition", "Theorem", "corollary", "conjecture",
    "remark", "note", "example", "QUESTION",
  ];
  const html = render(types.flatMap((type) => [`::: ${type}`, "Text.", ":::", ""]));
  assert.deepEqual(statements(html), [
    "definition:formal", "lemma:formal", "proposition:formal", "theorem:formal", "corollary:formal",
    "conjecture:formal", "remark:commentary", "note:commentary", "example:commentary", "question:commentary",
  ]);
});

test("accepts Pandoc's class form and trailing colons", () => {
  assert.deepEqual(statements(render(["::: {.lemma}", "Text.", ":::"])), ["lemma:formal"]);
  assert.deepEqual(statements(render(["::::: remark :::::", "Text.", ":::::"])), ["remark:commentary"]);
});

test("keeps paragraphs, lists, display math and footnotes inside one block", () => {
  const html = render([
    "Before.",
    "",
    "::: proposition",
    "**Proposition 1.** First paragraph with $x$.",
    "",
    "- one $a$",
    "- two[^n]",
    "",
    "$$",
    "\\|f\\|_{L^q} \\le C",
    "$$",
    "",
    "Last paragraph.",
    "",
    "[^n]: A note with $y$.",
    ":::",
    "",
    "After.",
  ]);
  const inside = html.slice(html.indexOf('<div class="statement'), html.lastIndexOf("</div>", html.indexOf(">After.")));
  assert.equal(count(inside, /<p\b/gu), 2);
  assert.equal(count(inside, /<li\b/gu), 2);
  assert.match(inside, /<div class="math-display"/u);
  assert.match(html, /Last paragraph\.<\/p>\n<\/div>/u);
  assert.match(html, /<\/div>\n<p[^>]*>After\.<\/p>/u);
  assert.match(html, /<section class="footnotes">[\s\S]*A note with <span class="math-inline">/u);
});

test("maps a block and its content to their source lines", () => {
  const html = render(["Intro.", "", "::: remark", "One.", "", "Two.", ":::"]);
  assert.match(html, /<div class="statement[^"]*"[^>]* data-source-start-line="3" data-source-end-line="7">/u);
  assert.match(html, /<p data-source-start-line="4" data-source-end-line="4">One\.<\/p>/u);
  assert.match(html, /<p data-source-start-line="6" data-source-end-line="6">Two\.<\/p>/u);
});

test("nests blocks, closing the innermost one first", () => {
  const html = render([
    ":::: theorem",
    "Statement.",
    "",
    "::: remark",
    "Inner $x$.",
    ":::",
    "",
    "Still the theorem.",
    "::::",
    "",
    "Outside.",
  ]);
  assert.deepEqual(statements(html), ["theorem:formal", "remark:commentary"]);
  assert.match(html, /Inner <span class="math-inline">[\s\S]*<\/p>\n<\/div>\n<p[^>]*>Still the theorem\.<\/p>\n<\/div>\n<p[^>]*>Outside\.<\/p>/u);
});

test("ignores fences inside fenced code", () => {
  const html = render(["::: example", "```", ":::", "```", "After the code.", ":::"]);
  assert.match(html, /<code[^>]*>:::\n<\/code>/u);
  assert.match(html, /<p[^>]*>After the code\.<\/p>\n<\/div>/u);
  assert.doesNotMatch(html, /no closing/u);
});

test("renders an unknown type as a generic block that names it", () => {
  const html = render(["::: lema", "Text $x$.", ":::"]);
  assert.deepEqual(statements(html), ["lema:unknown"]);
  assert.match(html, /<p class="statement-notice">Unknown block type “lema”<\/p>/u);
  assert.match(html, /Text <span class="math-inline">/u);

  // A type never becomes a class of its own.
  assert.match(render(["::: notice", "Text.", ":::"]), /<div class="statement statement-unknown" data-statement-type="notice"/u);
});

test("runs an unclosed block to the end and says so", () => {
  const html = render(["::: theorem", "Statement.", "", "More."]);
  assert.deepEqual(statements(html), ["theorem:formal"]);
  assert.match(html, /More\.<\/p>\n<p class="statement-notice">This block has no closing <code>:::<\/code> line\.<\/p>\n<\/div>/u);

  // Inside a list item, the block ends with the item.
  const listed = render(["- item", "  ::: note", "  Text.", "", "After."]);
  assert.match(listed, /Text\.<\/p>\n<p class="statement-notice">[^<]*<code>:::<\/code> line\.<\/p>\n<\/div>\n<\/li>/u);
  assert.match(listed, /<\/ul>\n<p[^>]*>After\.<\/p>/u);
});

test("leaves other colon lines as text", () => {
  assert.equal(statements(render(["::: two words", "Text.", ":::"])).length, 0);
  assert.equal(statements(render(":: theorem")).length, 0);
  assert.equal(statements(render("    ::: theorem")).length, 0);
});

test("folds a steps block under its first paragraph", () => {
  const html = render([
    ":::: steps",
    "**Key steps.** It follows from $x$.",
    "",
    "::: lemma",
    "**Lemma 1.** First.",
    ":::",
    "::::",
  ]);
  assert.match(html, /^<details class="statement statement-steps" data-statement-type="steps"/u);
  assert.doesNotMatch(html, /<details[^>]* open/u);
  assert.match(html, /<summary[^>]*><strong>Key steps\.<\/strong> It follows from <span class="math-inline">/u);
  assert.match(html, /<\/summary>\n<div class="statement statement-formal" data-statement-type="lemma"/u);
  assert.match(html, /<\/div>\n<\/details>\n$/u);
});

test("gives a steps block that starts with a statement a plain summary", () => {
  const html = render(["::: steps", "::: lemma", "First.", ":::", ":::"]);
  assert.match(html, /<details[^>]*>\n<summary class="statement-steps-default">Steps<\/summary>\n<div class="statement statement-formal"/u);
  assert.equal(count(html, /<summary/gu), 1);
});

test("nests steps blocks", () => {
  const html = render([
    "::::: steps",
    "Outer.",
    "",
    ":::: steps",
    "Inner.",
    "",
    "::: lemma",
    "Deep.",
    ":::",
    "::::",
    ":::::",
  ]);
  assert.equal(count(html, /<details class="statement statement-steps"/gu), 2);
  assert.match(html, /<summary[^>]*>Outer\.<\/summary>\n<details[^>]*>\n<summary[^>]*>Inner\.<\/summary>/u);
  assert.match(html, /Deep\.<\/p>\n<\/div>\n<\/details>\n<\/details>/u);
});
