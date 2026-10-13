import assert from "node:assert/strict";
import test from "node:test";
import { lineStartIndex, normalizeNewlines } from "../src/editor-text.js";

test("normalizes CRLF and CR line endings to LF", () => {
  assert.equal(normalizeNewlines("a\r\nb\rc\nd"), "a\nb\nc\nd");
  assert.equal(normalizeNewlines(""), "");
});

test("finds where a line starts", () => {
  const text = "first\nsecond\n\nfourth";
  assert.equal(lineStartIndex(text, 1), 0);
  assert.equal(lineStartIndex(text, 2), 6);
  assert.equal(lineStartIndex(text, 3), 13);
  assert.equal(lineStartIndex(text, 4), 14);
  assert.equal(lineStartIndex(text, 9), 14);
});
