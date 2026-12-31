import assert from "node:assert/strict";
import test from "node:test";
import { findSavedDocument, relatedDocuments } from "../src/saved-documents.js";

const documents = ["main.md", "parts/First Part.md", "parts/topic.yaml", "contents/related.md", "other.md"].map((path) => ({ path }));
const find = (openPath, sourceDocument, href) => {
  const target = findSavedDocument(documents, openPath, sourceDocument, href);
  return target && [target.document.path, target.fragment];
};

test("finds the document a link opens in a saved page", () => {
  assert.deepEqual(find("main.md", null, "parts/First%20Part.md#theorem%20A"), ["parts/First Part.md", "theorem A"]);
  assert.deepEqual(find("parts/First Part.md", null, "../MAIN.md?x=1"), ["main.md", null]);
  assert.deepEqual(find("parts/First Part.md", null, "./topic.yaml"), ["parts/topic.yaml", null]);
});

test("resolves a link in a file brought in relative to that file", () => {
  assert.deepEqual(find("main.md", "contents/step.md", "related.md"), ["contents/related.md", null]);
  assert.deepEqual(find("parts/First Part.md", "../contents/step.md", "related.md"), ["contents/related.md", null]);
});

test("finds nothing for documents that are not in the page", () => {
  assert.equal(find("main.md", null, "gone.md"), null);
  assert.equal(find("main.md", null, "../other.md"), null);
  assert.equal(find("main.md", null, "%E0%A4.md"), null);
});

test("gives the documents of a work that the page holds", () => {
  const inputs = { id: "b.md" };
  const page = [
    { path: "a.md", name: "a.md", source: "A", related: ["b.md", "gone.md"] },
    { path: "b.md", name: "b.md", source: "B", inputs, related: ["a.md"] },
  ];
  assert.deepEqual(relatedDocuments(page, page[0]), [{ name: "b.md", source: "B", inputs }]);
  assert.deepEqual(relatedDocuments(page, { path: "c.md" }), []);
});
