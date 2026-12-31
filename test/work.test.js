import assert from "node:assert/strict";
import test from "node:test";
import { createInputIndex } from "../src/inputs.js";
import { placePopup } from "../src/position.js";
import { readOutline, renderMarkdown } from "../src/renderer.js";
import { createWork } from "../src/work.js";

const block = (type, label) => `::: ${type}\n**${label}** Text.\n:::\n`;
const payload = (id, files) => ({
  id,
  targets: Object.fromEntries(Object.keys(files).map((path) => [path, path])),
  files: Object.entries(files).map(([path, source]) => ({ id: path, source, targets: {} })),
});

const ONE = `${block("note", "1.2. First item.")}\n${block("theorem", "Theorem 1.2.")}\n${block("theorem", "Theorem 7.")}`;
const TWO = "\\input[Contents]{contents/two.md}\n";
const CONTENTS = `${block("theorem", "Theorem 2.4.")}\n$$\nx\\tag{2.4.1}\n$$\n${block("remark", "Remark 1.2.")}\n${block("lemma", "Lemma 3.1.")}`;
const MAIN = "- **1.2.** First\n- **2.4.** Second\n";

function work(source, related = {}) {
  return createWork(
    { source, inputs: createInputIndex(null) },
    Object.entries({ "main.md": { source: MAIN }, "one.md": { source: ONE },
      "two.md": { source: TWO, inputs: payload("two.md", { "contents/two.md": CONTENTS }) }, ...related })
      .map(([name, document]) => ({ name, ...document })),
    readOutline,
  );
}

const references = (html) =>
  [...html.matchAll(/<span class="reference"[^>]*?((?: data-reference-[a-z]+="[^"]*")+)>([^<]*)<\/span>/gu)]
    .map(([, attributes, text]) => [text, ...[...attributes.matchAll(/data-reference-([a-z]+)="([^"]*)"/gu)].map(([, name, value]) => `${name} ${value}`)]);
const linksIn = (source, related) =>
  references(renderMarkdown(source, { findReference: work(source, related).finder(null, null) }));

test("finds statements, formulas and items of the other documents of a work", () => {
  assert.deepEqual(linksIn("By Theorem 2.4, (2.4.1) and the item (1.2)."), [
    ["Theorem 2.4", "document two.md", "kind theorem", "number 2.4"],
    ["2.4.1", "document two.md", "number 2.4.1"],
    ["1.2", "document one.md", "number 1.2"],
  ]);
});

test("looks in the reference's own document first", () => {
  const source = `${block("theorem", "Theorem 2.4.")}\nBy Theorem 2.4 and Lemma 3.1.`;
  assert.deepEqual(linksIn(source).map((link) => link[1]), ["label 0", "document two.md"]);
  // Two statements with one label leave it open which is meant, and the other documents do not decide.
  assert.deepEqual(linksIn(`${block("theorem", "Theorem 2.4.")}\n${block("theorem", "Theorem 2.4.")}\n\nBy Theorem 2.4.`), []);
});

test("does not link to other documents by a number without parts or one that several have", () => {
  assert.deepEqual(linksIn("By Theorem 7."), []);
  assert.deepEqual(linksIn("By Lemma 3.1.", { "three.md": { source: block("lemma", "Lemma 3.1.") } }), []);
});

test("resolves references in another document from that document", () => {
  const found = work("::: theorem\n**Theorem 5.1.** Text.\n:::\n");
  const [toSelf, toOpen] = references(renderMarkdown("By Lemma 3.1 and Theorem 5.1.", { findReference: found.finder("two.md", "contents/two.md") }));
  assert.deepEqual(toSelf.slice(1), ["document two.md", "kind lemma", "number 3.1"]);
  assert.deepEqual(toOpen.slice(1), ["label 0"]);
});

test("gives the text of a statement and finds it again after a change", () => {
  const found = work("Text.");
  const target = found.find("two.md", { kind: "theorem", number: "2.4" });
  assert.deepEqual([target.document, target.file], ["two.md", "contents/two.md"]);
  assert.equal(found.textOf("two.md", target.file), CONTENTS);
  assert.equal(found.find("two.md", { kind: "theorem", number: "9.9" }), null);
  assert.equal(found.find("gone.md", { kind: "theorem", number: "2.4" }), null);
  assert.equal(found.textOf(null, null), "Text.");
});

test("reads no other document until a reference needs one", () => {
  const read = [];
  const source = `${block("theorem", "Theorem 2.4.")}\nBy Theorem 2.4 and Theorem 7.`;
  const found = createWork({ source, inputs: createInputIndex(null) }, [{ name: "one.md", source: ONE }], (text, key) => {
    read.push(key);
    return readOutline(text);
  });
  renderMarkdown(source, { findReference: found.finder(null, null) });
  assert.deepEqual(read, [null]);
});

test("places a bubble above its line, or below where it fits better", () => {
  const area = { top: 60, bottom: 860 };
  const line = (top) => ({ top, bottom: top + 24 });
  assert.deepEqual(placePopup({ ...area, target: line(500), height: 200 }), { isAbove: true, maxHeight: 200 });
  assert.deepEqual(placePopup({ ...area, target: line(100), height: 200 }), { isAbove: false, maxHeight: 200 });
  assert.deepEqual(placePopup({ ...area, target: line(700), height: 2000 }), { isAbove: true, maxHeight: 400 });
  assert.deepEqual(placePopup({ ...area, target: line(450), height: 2000 }), { isAbove: true, maxHeight: 376 });
  assert.deepEqual(placePopup({ ...area, target: line(340), height: 2000 }), { isAbove: true, maxHeight: 266 });
  assert.deepEqual(placePopup({ ...area, target: line(320), height: 2000 }), { isAbove: false, maxHeight: 400 });
});
