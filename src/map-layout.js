/** The fold map is a tree drawn down the page: compact across, spacious down. */
export const MAP_GEOMETRY = Object.freeze({
  nodeWidth: 56,
  nodeHeight: 56,
  horizontalStep: 84,
  verticalStep: 132,
  paddingX: 48,
  paddingY: 44,
  minimumWidth: 640,
  minimumHeight: 620,
});

const DEFAULT_MAXIMUM_UNFOLDED_NODES = 50_000;

function nodeOrder(node, fallback) {
  return Number.isFinite(node.order) ? node.order : fallback;
}

function edgeOrder(edge, fallback) {
  return Number.isFinite(edge?.order) ? edge.order : fallback;
}

/**
 * Turns a graph whose nodes can be reached along several paths (a fold linked from two
 * places) into a tree with one occurrence per path, each carrying its `documentPath`.
 */
export function unfoldMap(nodes, edges, root, options = {}) {
  const maximumNodeCount =
    Number.isInteger(options.maximumNodeCount) && options.maximumNodeCount > 0
      ? options.maximumNodeCount
      : DEFAULT_MAXIMUM_UNFOLDED_NODES;
  const orderedDocuments = [];
  const documentById = new Map();

  for (const [index, node] of nodes.entries()) {
    if (!node || typeof node.id !== "string" || documentById.has(node.id)) continue;
    const normalized = { ...node, order: nodeOrder(node, index) };
    orderedDocuments.push(normalized);
    documentById.set(normalized.id, normalized);
  }

  orderedDocuments.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  if (orderedDocuments.length === 0) {
    return { nodes: [], edges: [], root: null, truncated: false };
  }

  const outgoing = new Map(orderedDocuments.map((node) => [node.id, []]));
  for (const [index, edge] of edges.entries()) {
    if (!documentById.has(edge?.from) || !documentById.has(edge?.to)) continue;
    outgoing.get(edge.from).push({
      edge,
      order: edgeOrder(edge, index),
      targetOrder: documentById.get(edge.to).order,
    });
  }
  for (const sourceEdges of outgoing.values()) {
    sourceEdges.sort(
      (a, b) =>
        a.order - b.order ||
        a.targetOrder - b.targetOrder ||
        a.edge.to.localeCompare(b.edge.to),
    );
  }

  const unfoldedNodes = [];
  const unfoldedEdges = [];
  const representedDocuments = new Set();
  let unfoldedRoot = null;
  let truncated = false;

  function createOccurrence(documentId, documentPath) {
    if (unfoldedNodes.length >= maximumNodeCount) {
      truncated = true;
      return null;
    }

    const documentNode = documentById.get(documentId);
    const occurrenceId = `map-occurrence-${unfoldedNodes.length}`;
    unfoldedNodes.push({
      ...documentNode,
      id: occurrenceId,
      documentId,
      documentPath,
    });
    representedDocuments.add(documentId);
    return occurrenceId;
  }

  function expandComponent(startDocumentId) {
    const startDocumentPath = [startDocumentId];
    const startOccurrenceId = createOccurrence(startDocumentId, startDocumentPath);
    if (startOccurrenceId === null) return null;

    const stack = [
      {
        documentId: startDocumentId,
        occurrenceId: startOccurrenceId,
        documentPath: startDocumentPath,
        ancestors: new Set([startDocumentId]),
      },
    ];

    while (stack.length > 0 && !truncated) {
      const current = stack.pop();
      const childFrames = [];
      for (const sourceEdge of outgoing.get(current.documentId)) {
        const childDocumentId = sourceEdge.edge.to;
        if (current.ancestors.has(childDocumentId)) continue;

        const documentPath = [...current.documentPath, childDocumentId];
        const childOccurrenceId = createOccurrence(childDocumentId, documentPath);
        if (childOccurrenceId === null) break;

        unfoldedEdges.push({
          ...sourceEdge.edge,
          from: current.occurrenceId,
          to: childOccurrenceId,
          order: sourceEdge.order,
        });
        const ancestors = new Set(current.ancestors);
        ancestors.add(childDocumentId);
        childFrames.push({
          documentId: childDocumentId,
          occurrenceId: childOccurrenceId,
          documentPath,
          ancestors,
        });
      }

      for (let index = childFrames.length - 1; index >= 0; index -= 1) {
        stack.push(childFrames[index]);
      }
    }

    return startOccurrenceId;
  }

  const preferredRoot = documentById.has(root) ? root : orderedDocuments[0].id;
  unfoldedRoot = expandComponent(preferredRoot);
  for (const documentNode of orderedDocuments) {
    if (truncated) break;
    if (!representedDocuments.has(documentNode.id)) {
      expandComponent(documentNode.id);
    }
  }

  return {
    nodes: unfoldedNodes,
    edges: unfoldedEdges,
    root: unfoldedRoot,
    truncated,
  };
}

/**
 * Places a tree down the page: each node one step below its parent, and each parent
 * centered over its children, which keep their link order from left to right.
 */
export function layoutMap(nodes, edges, root, geometry = MAP_GEOMETRY) {
  const settings = { ...MAP_GEOMETRY, ...geometry };
  const orderedNodes = [];
  const nodeById = new Map();

  for (const [index, node] of nodes.entries()) {
    if (!node || typeof node.id !== "string" || nodeById.has(node.id)) continue;
    const normalized = { ...node, order: nodeOrder(node, index) };
    orderedNodes.push(normalized);
    nodeById.set(normalized.id, normalized);
  }

  orderedNodes.sort((a, b) => a.order - b.order);
  if (orderedNodes.length === 0) {
    return {
      positions: new Map(),
      width: settings.minimumWidth,
      height: settings.minimumHeight,
    };
  }

  const outgoing = new Map(orderedNodes.map((node) => [node.id, []]));
  for (const [index, edge] of edges.entries()) {
    if (!nodeById.has(edge?.from) || !nodeById.has(edge?.to)) continue;
    outgoing.get(edge.from).push({
      id: edge.to,
      order: edgeOrder(edge, index),
    });
  }

  for (const targets of outgoing.values()) {
    targets.sort(
      (a, b) =>
        a.order - b.order ||
        nodeById.get(a.id).order - nodeById.get(b.id).order ||
        a.id.localeCompare(b.id),
    );
  }

  const primaryParents = new Map();
  const primaryChildOrders = new Map();
  const depths = new Map();
  const preferredRoot = nodeById.has(root) ? root : orderedNodes[0].id;

  function discoverComponent(startId) {
    const queue = [startId];
    depths.set(startId, 0);

    for (let index = 0; index < queue.length; index += 1) {
      const sourceId = queue[index];
      const childDepth = depths.get(sourceId) + 1;

      for (const target of outgoing.get(sourceId)) {
        const targetId = target.id;
        if (depths.has(targetId)) continue;
        depths.set(targetId, childDepth);
        primaryParents.set(targetId, sourceId);
        primaryChildOrders.set(targetId, target.order);
        queue.push(targetId);
      }
    }
  }

  discoverComponent(preferredRoot);
  for (const node of orderedNodes) {
    if (!depths.has(node.id)) discoverComponent(node.id);
  }

  const children = new Map(orderedNodes.map((node) => [node.id, []]));
  for (const [childId, parentId] of primaryParents) {
    children.get(parentId).push(childId);
  }
  for (const childIds of children.values()) {
    childIds.sort(
      (a, b) =>
        primaryChildOrders.get(a) - primaryChildOrders.get(b) ||
        nodeById.get(a).order - nodeById.get(b).order ||
        a.localeCompare(b),
    );
  }

  const componentRoots = orderedNodes
    .filter((node) => !primaryParents.has(node.id))
    .sort((a, b) => {
      if (a.id === preferredRoot) return -1;
      if (b.id === preferredRoot) return 1;
      return a.order - b.order;
    });
  const subtreeRanges = new Map();
  let nextLeafColumn = 0;

  function placeSubtree(nodeId) {
    const childIds = children.get(nodeId);
    if (childIds.length === 0) {
      const range = { first: nextLeafColumn, last: nextLeafColumn };
      subtreeRanges.set(nodeId, range);
      nextLeafColumn += 1;
      return range;
    }

    const firstChildRange = placeSubtree(childIds[0]);
    let lastChildRange = firstChildRange;
    for (const childId of childIds.slice(1)) {
      lastChildRange = placeSubtree(childId);
    }

    const range = { first: firstChildRange.first, last: lastChildRange.last };
    subtreeRanges.set(nodeId, range);
    return range;
  }

  for (const [index, componentRoot] of componentRoots.entries()) {
    if (index > 0) nextLeafColumn += 1;
    placeSubtree(componentRoot.id);
  }

  const contentWidth = Math.max(0, nextLeafColumn - 1) * settings.horizontalStep + settings.nodeWidth;
  const offsetX = Math.max(settings.paddingX, (settings.minimumWidth - contentWidth) / 2);
  const positions = new Map();
  let maximumDepth = 0;

  for (const node of orderedNodes) {
    const depth = depths.get(node.id);
    const range = subtreeRanges.get(node.id);
    maximumDepth = Math.max(maximumDepth, depth);
    positions.set(node.id, {
      x: offsetX + ((range.first + range.last) / 2) * settings.horizontalStep,
      y: settings.paddingY + depth * settings.verticalStep,
      depth,
    });
  }

  return {
    positions,
    width: Math.max(settings.minimumWidth, contentWidth + settings.paddingX * 2),
    height: Math.max(
      settings.minimumHeight,
      settings.paddingY * 2 + maximumDepth * settings.verticalStep + settings.nodeHeight,
    ),
  };
}

/** Draws each edge as an orthogonal branch from the bottom of the parent to the top of the child. */
export function routeMapEdges(edges, layout, geometry = MAP_GEOMETRY) {
  const settings = { ...MAP_GEOMETRY, ...geometry };
  return edges
    .filter((edge) => layout.positions.has(edge?.from) && layout.positions.has(edge?.to))
    .map((edge) => {
      const source = layout.positions.get(edge.from);
      const target = layout.positions.get(edge.to);
      const sourceX = source.x + settings.nodeWidth / 2;
      const targetX = target.x + settings.nodeWidth / 2;
      const isForward = target.y > source.y;
      const sourceY = isForward ? source.y + settings.nodeHeight : source.y;
      const targetY = isForward ? target.y : target.y + settings.nodeHeight;
      const branchY = (sourceY + targetY) / 2;

      return {
        edge,
        sourceX,
        targetX,
        sourceY,
        targetY,
        path: `M ${sourceX} ${sourceY} V ${branchY} H ${targetX} V ${targetY}`,
      };
    });
}
