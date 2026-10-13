import assert from "node:assert/strict";
import test from "node:test";
import { mapPosition, monotonicPairs } from "../src/scroll-sync.js";

test("keeps only pairs that increase on both sides", () => {
  const pairs = monotonicPairs([
    { editor: 0, preview: 0 },
    { editor: 300, preview: 900 },
    { editor: 100, preview: 400 },
    { editor: 200, preview: 350 },
    { editor: 200, preview: 500 },
    { editor: Number.NaN, preview: 600 },
  ]);
  assert.deepEqual(pairs, [
    { editor: 0, preview: 0 },
    { editor: 100, preview: 400 },
    { editor: 200, preview: 500 },
    { editor: 300, preview: 900 },
  ]);
});

test("maps positions both ways between pairs", () => {
  const pairs = [
    { editor: 0, preview: 0 },
    { editor: 100, preview: 400 },
    { editor: 300, preview: 900 },
  ];
  assert.equal(mapPosition(pairs, 50, "editor", "preview"), 200);
  assert.equal(mapPosition(pairs, 200, "editor", "preview"), 650);
  assert.equal(mapPosition(pairs, 650, "preview", "editor"), 200);
  assert.equal(mapPosition(pairs, 100, "editor", "preview"), 400);
  for (const value of [0, 37, 100, 255, 300]) {
    const there = mapPosition(pairs, value, "editor", "preview");
    assert.equal(mapPosition(pairs, there, "preview", "editor"), value);
  }
});

test("keeps the offset beyond the outermost pairs", () => {
  const pairs = [
    { editor: 10, preview: 100 },
    { editor: 20, preview: 200 },
  ];
  assert.equal(mapPosition(pairs, 5, "editor", "preview"), 95);
  assert.equal(mapPosition(pairs, 30, "editor", "preview"), 210);
  assert.equal(mapPosition([], 30, "editor", "preview"), null);
});
