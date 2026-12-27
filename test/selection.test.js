import assert from "node:assert/strict";
import test from "node:test";
import { mergeLines, tidyText } from "../src/selection.js";

const range = (file, startLine, endLine) => ({ file, startLine, endLine });

test("joins the lines of neighbouring blocks in one file", () => {
  assert.deepEqual(mergeLines([range(null, 4, 4), range(null, 4, 4), range(null, 6, 9)]), [range(null, 4, 9)]);
  // A list item spans its nested items, which come after its own text.
  assert.deepEqual(mergeLines([range("a.md", 3, 8), range("a.md", 5, 5)]), [range("a.md", 3, 8)]);
  assert.deepEqual(mergeLines([]), []);
});

test("keeps files apart in reading order", () => {
  assert.deepEqual(
    mergeLines([range(null, 2, 2), range("contents/a.md", 1, 3), range("contents/a.md", 5, 5), range(null, 11, 11)]),
    [range(null, 2, 2), range("contents/a.md", 1, 5), range(null, 11, 11)],
  );
});

test("puts each block's text on a line of its own", () => {
  assert.equal(tidyText("  First\u00a0 block \n\n\n $x^2$  second\n"), "First block\n$x^2$ second");
  assert.equal(tidyText(" \n "), "");
});
