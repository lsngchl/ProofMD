import assert from "node:assert/strict";
import test from "node:test";

import { layoutMap, MAP_GEOMETRY, routeMapEdges, unfoldMap } from "../src/map-layout.js";

const compact = {
  minimumWidth: 0,
  minimumHeight: 0,
  paddingX: 0,
  paddingY: 0,
};

function node(id, order) {
  return { id, order };
}

function edge(from, to, order) {
  return Number.isFinite(order) ? { from, to, order } : { from, to };
}

test("unfolds shared folds into one occurrence per path", () => {
  const nodes = [
    node("root", 0),
    node("A", 1),
    node("B", 2),
    { ...node("C", 3), label: "Shared result", detail: "shared/result.md" },
    node("D", 4),
  ];
  const edges = [
    edge("root", "A", 0),
    edge("root", "B", 1),
    edge("A", "C", 0),
    edge("B", "C", 0),
    edge("C", "D", 0),
  ];
  const unfolded = unfoldMap(nodes, edges, "root");

  assert.equal(unfolded.nodes.length, 7);
  assert.equal(unfolded.edges.length, 6);
  const shared = unfolded.nodes.filter((occurrence) => occurrence.documentId === "C");
  assert.equal(shared.length, 2);
  assert.equal(unfolded.nodes.filter((occurrence) => occurrence.documentId === "D").length, 2);
  assert.ok(shared.every((occurrence) => occurrence.label === "Shared result" && occurrence.detail === "shared/result.md"));
  assert.ok(shared.some((occurrence) => occurrence.documentPath.join("/") === "root/A/C"));

  const incomingCounts = new Map();
  for (const unfoldedEdge of unfolded.edges) {
    incomingCounts.set(unfoldedEdge.to, (incomingCounts.get(unfoldedEdge.to) ?? 0) + 1);
  }
  assert.ok([...incomingCounts.values()].every((count) => count === 1));
});

test("places siblings left to right in link order", () => {
  const nodes = [node("root", 0), node("lower", 1), node("upper", 2), node("middle", 3)];
  const edges = [edge("root", "lower", 2), edge("root", "upper", 0), edge("root", "middle", 1)];
  const layout = layoutMap(nodes, edges, "root", compact);

  assert.ok(layout.positions.get("upper").x < layout.positions.get("middle").x);
  assert.ok(layout.positions.get("middle").x < layout.positions.get("lower").x);
});

test("keeps sibling subtrees apart when a middle branch grows", () => {
  const originalNodes = [
    node("A", 0),
    node("B", 1),
    node("C", 2),
    node("D", 3),
    ...[1, 2, 3, 4].map((index) => node(`B${index}`, 3 + index)),
    ...[1, 2, 3, 4, 5].map((index) => node(`D${index}`, 7 + index)),
  ];
  const originalEdges = [
    edge("A", "B"),
    edge("A", "C"),
    edge("A", "D"),
    ...[1, 2, 3, 4].map((index) => edge("B", `B${index}`)),
    ...[1, 2, 3, 4, 5].map((index) => edge("D", `D${index}`)),
  ];
  const before = layoutMap(originalNodes, originalEdges, "A", compact);
  const after = layoutMap(
    [...originalNodes, node("C1", 13), node("C2", 14), node("C3", 15)],
    [...originalEdges, edge("C", "C1"), edge("C", "C2"), edge("C", "C3")],
    "A",
    compact,
  );

  assert.ok(after.positions.get("B4").x < after.positions.get("C1").x);
  assert.ok(after.positions.get("C3").x < after.positions.get("D1").x);
  assert.equal(after.positions.get("B1").x, before.positions.get("B1").x);
  assert.ok(after.positions.get("D1").x > before.positions.get("D1").x);
});

test("keeps the tree compact across and spacious down the page", () => {
  const nodes = [
    node("root", 0),
    node("left", 1),
    node("middle", 2),
    node("right", 3),
    ...[1, 2, 3, 4].map((index) => node(`deep-${index}`, 3 + index)),
  ];
  const edges = [
    edge("root", "left", 0),
    edge("root", "middle", 1),
    edge("root", "right", 2),
    edge("middle", "deep-1"),
    edge("deep-1", "deep-2"),
    edge("deep-2", "deep-3"),
    edge("deep-3", "deep-4"),
  ];
  const layout = layoutMap(nodes, edges, "root");

  assert.equal(layout.positions.get("middle").x - layout.positions.get("left").x, MAP_GEOMETRY.horizontalStep);
  assert.equal(layout.positions.get("deep-4").y - layout.positions.get("deep-3").y, MAP_GEOMETRY.verticalStep);
  assert.ok(layout.height > layout.width);
});

test("routes edges as orthogonal branches from one point under the parent", () => {
  const nodes = [node("root", 0), node("left", 1), node("right", 2)];
  const edges = [edge("root", "left", 0), edge("root", "right", 1)];
  const layout = layoutMap(nodes, edges, "root");
  const routes = routeMapEdges(edges, layout);

  assert.equal(new Set(routes.map((route) => route.sourceX)).size, 1);
  assert.ok(routes.every((route) => /^M .* V .* H .* V .*$/u.test(route.path)));
});
