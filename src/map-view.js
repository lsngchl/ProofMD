import { layoutMap, MAP_GEOMETRY, routeMapEdges, unfoldMap } from "./map-layout.js";
import { elements } from "./ui.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2;
const ZOOM_STEP = 0.1;

let foldMap = null;
let camera = { key: null, x: 0, y: 0, zoom: 1, initialized: false };
let rendered = null;
let panPointer = null;
let revealFold = () => {};

const isOpen = () => !elements.mapOverlay.hidden;

/** Shows the fold structure of the open ProofFold document, or nothing for other documents. */
export function setProofFoldMap(map) {
  foldMap = map;
  const count = map?.nodes.length ?? 0;
  elements.mapButton.disabled = count === 0;
  elements.mapCount.textContent = String(count);

  const key = map?.root ?? null;
  if (camera.key !== key) camera = { key, x: 0, y: 0, zoom: 1, initialized: false };
  if (count === 0) {
    closeMap();
  } else if (isOpen()) {
    renderMap();
    if (!camera.initialized) window.requestAnimationFrame(fitToViewport);
  }
}

function renderMap() {
  const unfolded = unfoldMap(foldMap.nodes, foldMap.edges, foldMap.root);
  const layout = layoutMap(unfolded.nodes, unfolded.edges, unfolded.root);
  rendered = { layout };

  elements.mapHelpText.textContent = [
    "Select a fold to open it in place",
    unfolded.truncated ? "Showing part of a very large map" : null,
  ].filter(Boolean).join(" · ");
  elements.mapSurface.style.width = `${layout.width}px`;
  elements.mapSurface.style.height = `${layout.height}px`;
  elements.mapEdges.setAttribute("width", String(layout.width));
  elements.mapEdges.setAttribute("height", String(layout.height));
  elements.mapEdges.setAttribute("viewBox", `0 0 ${layout.width} ${layout.height}`);

  const paths = routeMapEdges(unfolded.edges, layout).map((route) => {
    const path = document.createElementNS(SVG_NAMESPACE, "path");
    path.setAttribute("d", route.path);
    return path;
  });
  elements.mapEdgeLayer.replaceChildren(...paths);

  const nodes = [...unfolded.nodes]
    .filter((node) => layout.positions.has(node.id))
    .sort((a, b) => {
      const first = layout.positions.get(a.id);
      const second = layout.positions.get(b.id);
      return first.x - second.x || first.y - second.y || a.order - b.order;
    })
    .map((node) => renderNode(node, layout.positions.get(node.id)));
  elements.mapNodeLayer.replaceChildren(...nodes);

  constrainCamera();
  applyCamera();
}

function renderNode(node, position) {
  const isRoot = node.documentId === foldMap.root;

  const button = document.createElement("button");
  button.type = "button";
  button.className = "map-node";
  button.classList.toggle("is-root", isRoot);
  button.title = [node.label, node.detail].filter(Boolean).join(" · ");
  button.setAttribute("aria-label", [`${node.label}.`, node.detail].join(" "));
  button.addEventListener("click", () => {
    closeMap();
    revealFold(node.documentPath.slice(1));
  });

  const shell = document.createElement("div");
  shell.className = "map-node-shell";
  shell.style.width = `${MAP_GEOMETRY.nodeWidth}px`;
  shell.style.height = `${MAP_GEOMETRY.nodeHeight}px`;
  shell.style.transform = `translate(${position.x}px, ${position.y}px)`;
  shell.append(button);
  return shell;
}

// Camera -----------------------------------------------------------------------------

const clampZoom = (zoom) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));

function constrainCamera() {
  const width = elements.mapViewport.clientWidth;
  const height = elements.mapViewport.clientHeight;
  if (!rendered || width === 0 || height === 0) return;

  const margin = Math.min(100, width * 0.25, height * 0.25);
  camera.x = Math.min(width - margin, Math.max(margin - rendered.layout.width * camera.zoom, camera.x));
  camera.y = Math.min(height - margin, Math.max(margin - rendered.layout.height * camera.zoom, camera.y));
}

function applyCamera() {
  elements.mapSurface.style.transform = `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`;
  const percentage = Math.round(camera.zoom * 100);
  elements.mapZoomSlider.value = String(percentage);
  elements.mapZoomValue.textContent = `${percentage}%`;
  elements.mapZoomOutButton.disabled = camera.zoom <= MIN_ZOOM;
  elements.mapZoomInButton.disabled = camera.zoom >= MAX_ZOOM;
}

function setZoom(nextZoom, anchorX, anchorY) {
  const zoom = clampZoom(nextZoom);
  if (zoom === camera.zoom) return;

  const fixedX = Number.isFinite(anchorX) ? anchorX : elements.mapViewport.clientWidth / 2;
  const fixedY = Number.isFinite(anchorY) ? anchorY : elements.mapViewport.clientHeight / 2;
  camera.x = fixedX - ((fixedX - camera.x) / camera.zoom) * zoom;
  camera.y = fixedY - ((fixedY - camera.y) / camera.zoom) * zoom;
  camera.zoom = zoom;
  camera.initialized = true;
  constrainCamera();
  applyCamera();
}

function fitToViewport() {
  const width = elements.mapViewport.clientWidth;
  const height = elements.mapViewport.clientHeight;
  if (!rendered || width === 0 || height === 0) return;

  camera.zoom = clampZoom(Math.min((width - 64) / rendered.layout.width, (height - 64) / rendered.layout.height));
  camera.x = (width - rendered.layout.width * camera.zoom) / 2;
  camera.y = (height - rendered.layout.height * camera.zoom) / 2;
  camera.initialized = true;
  constrainCamera();
  applyCamera();
}

// Opening and input ------------------------------------------------------------------

function openMap() {
  if (elements.mapButton.disabled) return;
  elements.mapOverlay.hidden = false;
  elements.mapButton.setAttribute("aria-expanded", "true");
  document.body.classList.add("map-is-open");
  renderMap();
  window.requestAnimationFrame(() => {
    if (!camera.initialized) fitToViewport();
    elements.mapCloseButton.focus({ preventScroll: true });
  });
}

export function closeMap() {
  if (!isOpen()) return;
  endPan();
  const focusWasInside = elements.mapOverlay.contains(document.activeElement);
  elements.mapOverlay.hidden = true;
  elements.mapButton.setAttribute("aria-expanded", "false");
  document.body.classList.remove("map-is-open");
  if (focusWasInside) elements.mapButton.focus({ preventScroll: true });
}

export function toggleMap() {
  if (isOpen()) closeMap();
  else openMap();
}

export function isMapOpen() {
  return isOpen();
}

function endPan(event) {
  if (!panPointer || (event && event.pointerId !== panPointer.id)) return;
  if (elements.mapViewport.hasPointerCapture(panPointer.id)) {
    elements.mapViewport.releasePointerCapture(panPointer.id);
  }
  panPointer = null;
  elements.mapViewport.classList.remove("is-panning");
}

/** Converts a wheel event to a zoom factor, treating line and page scrolling like pixels. */
function wheelZoomFactor(event) {
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? 400 : 1;
  return Math.exp(-event.deltaY * unit * 0.0015);
}

export function initMapView({ revealFoldPath }) {
  revealFold = revealFoldPath;

  elements.mapButton.addEventListener("click", toggleMap);
  elements.mapCloseButton.addEventListener("click", closeMap);
  elements.mapOverlay.addEventListener("click", (event) => {
    if (event.target === elements.mapOverlay) closeMap();
  });
  elements.mapZoomOutButton.addEventListener("click", () => setZoom(camera.zoom - ZOOM_STEP));
  elements.mapZoomInButton.addEventListener("click", () => setZoom(camera.zoom + ZOOM_STEP));
  elements.mapZoomSlider.addEventListener("input", (event) => setZoom(Number(event.target.value) / 100));

  const viewport = elements.mapViewport;
  viewport.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest(".map-node-shell")) return;
    event.preventDefault();
    panPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add("is-panning");
  });
  viewport.addEventListener("pointermove", (event) => {
    if (!panPointer || event.pointerId !== panPointer.id) return;
    event.preventDefault();
    camera.x += event.clientX - panPointer.x;
    camera.y += event.clientY - panPointer.y;
    panPointer.x = event.clientX;
    panPointer.y = event.clientY;
    camera.initialized = true;
    constrainCamera();
    applyCamera();
  });
  viewport.addEventListener("pointerup", endPan);
  viewport.addEventListener("pointercancel", endPan);
  viewport.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (event.deltaY === 0) return;
    const bounds = viewport.getBoundingClientRect();
    setZoom(camera.zoom * wheelZoomFactor(event), event.clientX - bounds.left, event.clientY - bounds.top);
  }, { passive: false });
}
