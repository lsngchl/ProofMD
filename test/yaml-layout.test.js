import assert from "node:assert/strict";
import test from "node:test";
import { renderMarkdown, renderMarkdownInline } from "../src/renderer.js";
import { isYamlName } from "../src/links.js";
import { createReferenceFinder, layoutYaml } from "../src/yaml-layout.js";

const topic = [
  "title: Flat histories",
  "prefix: BS",
  "summary: |-",
  "  Pair updates keep the energy constant,",
  "  with $\\sqrt{2N}$ signings.",
  "status:",
  "  state: parked",
  "  reason: Waiting for EF-22.",
  "issues:",
  "  - id: EF-13",
  "    group: form 2",
  "    question: Short question.",
  "    state: open",
  "    record: notes.md Claim 9",
  "    draft: —",
  "  - id: EF-5",
  "    group: form 2",
  "    question: |-",
  "      A longer question that goes on",
  "      over two lines.",
  "    state: proved",
  "    record: tree.md Claim 2",
  "  - id: EF-22",
  "    group: form 2",
  "    question: Third.",
  "    state: open",
  "    record: tree.md Claim 12",
  "next_steps:",
  "  - issues: [EF-22]",
  "    action: Test the minimizer.",
  "",
].join("\n");

test("recognizes YAML file names", () => {
  assert.ok(isYamlName("topic.yaml") && isYamlName("A.YML"));
  assert.ok(!isYamlName("notes.md") && !isYamlName("yaml") && !isYamlName(null));
});

test("lays out a topic file as a title, fields, and sections", () => {
  const { title, documents, ids, error } = layoutYaml(topic);
  assert.equal(error, null);
  assert.deepEqual(title, { text: "Flat histories", lines: { startLine: 1, endLine: 1 } });
  assert.deepEqual(ids, ["EF-13", "EF-5", "EF-22"]);

  const [prefix, summary, status, issues, nextSteps] = documents[0];
  assert.equal(prefix.type, "fields");
  assert.deepEqual(prefix.rows.map(({ label, value }) => [label, value.text]), [["prefix", "BS"]]);
  assert.equal(summary.type, "section");
  assert.equal(summary.label, "Summary");
  assert.equal(summary.value.type, "text");
  assert.deepEqual(summary.lines, { startLine: 3, endLine: 5 });
  assert.equal(status.value.type, "fields");
  assert.equal(nextSteps.label, "Next steps");
  assert.deepEqual(issues.lines, { startLine: 9, endLine: 27 });
});

test("gives each key of a list one role in every item", () => {
  const issues = layoutYaml(topic).documents[0][3];
  assert.deepEqual(issues.counts, [{ state: "open", count: 2 }, { state: "proved", count: 1 }]);
  assert.deepEqual(issues.value.common.map(({ label, value }) => [label, value.text]), [["group", "form 2"]]);

  const [first, second] = issues.value.items;
  assert.deepEqual(first.title, { label: "id", text: "EF-13", isId: true, lines: { startLine: 10, endLine: 10 } });
  assert.equal(first.id, "EF-13");
  assert.deepEqual(first.badge, { label: "state", text: "open", lines: { startLine: 13, endLine: 13 } });
  assert.deepEqual(first.meta.map(({ label, value }) => [label, value.text]), [["record", "notes.md Claim 9"]]);
  // A key that is long in any item is prose in every item; the empty draft is left out.
  assert.deepEqual(first.body.map(({ label, value }) => [label, value.type, value.text]), [[null, "short", "Short question."]]);
  assert.deepEqual(second.body.map(({ value }) => value.type), ["text"]);
  assert.deepEqual(second.lines, { startLine: 16, endLine: 22 });

  const step = layoutYaml(topic).documents[0][4].value.items[0];
  assert.equal(step.title, null);
  assert.deepEqual(step.meta[0].value, { type: "values", values: ["EF-22"], lines: { startLine: 29, endLine: 29 } });
});

test("shows shared lists and prose once, and keeps each header field's own lines", () => {
  const { documents } = layoutYaml([
    "items:",
    "  - id: A",
    "    group: [x, y]",
    "    note: |-",
    "      Shared prose",
    "      on two lines.",
    "    state: open",
    "    record: notes.md",
    "  - id: B",
    "    group: [x, y]",
    "    note: |-",
    "      Shared prose",
    "      on two lines.",
    "    state: done",
    "    record: other.md",
  ].join("\n"));
  const { common, items } = documents[0][0].value;
  assert.deepEqual(common.map(({ label, value, lines }) => [label, value.type, lines.startLine]), [
    ["group", "values", 3],
    ["note", "text", 4],
  ]);
  const [first] = items;
  assert.deepEqual(first.body, []);
  assert.deepEqual(first.title.lines, { startLine: 2, endLine: 2 });
  assert.deepEqual(first.badge.lines, { startLine: 7, endLine: 7 });
  assert.deepEqual(first.meta.map(({ label, lines }) => [label, lines.startLine]), [["record", 8]]);
});

test("labels the body only when it holds several kinds of field", () => {
  const { documents } = layoutYaml([
    "established:",
    "  - result: First result.",
    "    sources: [a]",
    "  - result: |-",
    "      Second result,",
    "      on two lines.",
    "    sources:",
    "      - path research/ledgers/a-very-long-reference-name-that-does-not-fit.md",
  ].join("\n"));
  const [first] = documents[0][0].value.items;
  assert.equal(first.title, null, "A first key that spans lines anywhere is no title.");
  assert.deepEqual(first.body.map(({ label }) => label), ["result", "sources"]);
});

test("reports the first syntax error with its line", () => {
  const { error, documents } = layoutYaml("a: [1, 2\nb: c\n");
  assert.equal(documents.length, 0);
  assert.equal(error.line, 2);
  assert.doesNotMatch(error.message, /at line|column/u);
});

test("lays out empty sources, plain lists, and several documents", () => {
  assert.deepEqual(layoutYaml("").documents, []);
  assert.deepEqual(layoutYaml("candidates: []\n").documents[0][0].rows[0].value.type, "empty");
  const several = layoutYaml("a: 1\n---\n- x\n- y\n");
  assert.equal(several.documents.length, 2);
  assert.deepEqual(several.documents[1][0].values, ["x", "y"]);
});

test("finds file names and ids only as whole words", () => {
  const find = createReferenceFinder({ files: { "tree.md": "../records/tree.md" }, ids: ["EF-2", "EF-22"] });
  const text = "EF-22 and EF-2, not EF-222 or xtree.md or tree.mdx or tree.md~ or a%20tree.md; see tree.md Claim 2 (EF-2).";
  assert.deepEqual(
    find(text).map(({ start, end, kind, target }) => [text.slice(start, end), kind, target]),
    [
      ["EF-22", "id", "EF-22"],
      ["EF-2", "id", "EF-2"],
      ["tree.md", "file", "../records/tree.md"],
      ["EF-2", "id", "EF-2"],
    ],
  );
  assert.deepEqual(createReferenceFinder({})("EF-2 tree.md"), []);
});

test("keeps bare .md file names as text instead of web links", () => {
  assert.doesNotMatch(renderMarkdown("See tree-signing-history.md Claim 2."), /<a /u);
  assert.doesNotMatch(renderMarkdown("See café.md Claim 2."), /<a /u);
  assert.match(renderMarkdown("See example.org/notes."), /<a href="http:\/\/example\.org\/notes"/u);
  assert.match(renderMarkdown("See https://example.org/a.md."), /<a href="https:\/\/example\.org\/a\.md"/u);
});

test("renders short values inline with mathematics", () => {
  const html = renderMarkdownInline("defect, $Q_p$");
  assert.doesNotMatch(html, /<p/u);
  assert.match(html, /class="math-inline"/u);
});
