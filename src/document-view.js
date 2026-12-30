import { listContents } from "./contents-plugin.js";
import { activeInputIndex, createInputIndex, findInput } from "./inputs.js";
import { isYamlName, linkKind } from "./links.js";
import { adjustMathTagLayout } from "./math-layout.js";
import { chooseAnchor } from "./position.js";
import { connectReferences } from "./reference-plugin.js";
import { readSelection } from "./selection.js";
import { announce, elements, host, post, waitForPaint } from "./ui.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
const SOURCE_BLOCK_SELECTOR = "[data-source-start-line][data-source-end-line]";

let rendererPromise = null;
let yamlViewPromise = null;
let renderGeneration = 0;
let renderInstance = 0;
let pendingOpen = null;
// The render options of the open Markdown document itself, which fix its anchors' ids.
let entryAnchorScope = null;
// Places to return to, one for each jump to a target in the open document.
let jumpOrigins = [];
let contextId = null;
// The open document as the host last sent it, and the editor's unsaved text shown instead.
let current = null;
let draft = null;
let shownSource = null;
let compiledMacros = null;
let inputs = createInputIndex(null);
// Links references by number to their targets in the open document and its files.
let references = null;
// The outlines of the files brought in, by file id, read again only when a file's text changes.
let outlines = new Map();
// Files and steps blocks the reader opened, kept open when the document is rendered again.
let expandedKeys = new Set();
// Files and steps blocks opened only for printing, closed again afterwards.
let openedForPrint = [];
// Fills in a file's content when it is first opened, by the file's <details> element.
const inputLoaders = new WeakMap();
let activeInput = null;
let collapseFrame = null;
let mathLayoutFrame = null;

function loadRenderer() {
  rendererPromise ??= import("./renderer.js");
  return rendererPromise;
}

function loadYamlView() {
  yamlViewPromise ??= import("./yaml-view.js");
  return yamlViewPromise;
}

// Rendering --------------------------------------------------------------------------

/**
 * Shows a document the host opened, at the anchor `fragment` when the link that opened it
 * named one, else optionally at a remembered reading position.
 */
export function openDocument({ source, name, contextId: nextContextId, revision, macros, links, restorePosition, fragment, inputs: payload }) {
  if (typeof source !== "string") return;
  contextId = Number.isInteger(nextContextId) ? nextContextId : null;
  current = { source, name, payload, revision, macros, links };
  draft = null;
  jumpOrigins = [];
  pendingOpen = {
    restorePosition: restorePosition ?? null,
    fragment: typeof fragment === "string" && fragment ? fragment : null,
  };
  render(source, name, payload, { reload: false, ...pendingOpen });
}

/**
 * Re-renders the open document after it or a file it brings in changed on disk, keeping what
 * is open and the position. Unsaved editor text stays on screen, with the new files in it.
 */
export function reloadDocument({ source, name, revision, macros, links, inputs: payload }) {
  if (typeof source !== "string" || !current) return;
  current = { source, name, payload, revision, macros, links };
  const shown = draft ?? source;
  // A reload that overtakes an unfinished open replaces it, keeping where it was going.
  if (pendingOpen) {
    render(shown, name, payload, { reload: false, ...pendingOpen });
  } else {
    render(shown, name, payload, { reload: true, restorePosition: currentDocumentPosition() });
  }
}

/** The open document as the host last sent it, or null when none is open. */
export function openDocumentState() {
  return current && Number.isInteger(contextId)
    ? { contextId, source: current.source, revision: current.revision }
    : null;
}

/** Records that the host saved the open document as `source`. */
export function applySavedDocument({ contextId: savedContextId, source, revision }) {
  if (!current || savedContextId !== contextId || typeof source !== "string") return false;
  current = { ...current, source, revision };
  return true;
}

/**
 * Shows unsaved editor text in place of the document, or the document itself again
 * for null. Resolves once the preview is up to date.
 */
export function showDraft(text) {
  if (!current) return Promise.resolve();
  draft = text;
  const source = text ?? current.source;
  if (source === shownSource) return Promise.resolve();
  return render(source, current.name, current.payload, {
    reload: true,
    restorePosition: currentDocumentPosition(),
  });
}

async function render(source, name, payload, { reload, restorePosition, fragment = null }) {
  const generation = ++renderGeneration;
  shownSource = source;
  if (!reload) {
    setLoading(true);
    await waitForPaint();
  }

  let renderer;
  try {
    renderer = await loadRenderer();
    const yamlView = isYamlName(name) ? await loadYamlView() : null;
    if (generation !== renderGeneration) return;
    renderInto(source, typeof name === "string" ? name : "Untitled.md", renderer, yamlView, payload, reload);
  } catch (error) {
    if (generation !== renderGeneration) return;
    pendingOpen = null;
    shownSource = null;
    showRenderError(error);
    return;
  }

  try {
    await document.fonts?.ready;
  } catch {
    // Font readiness only refines layout.
  }
  await waitForPaint();
  if (generation !== renderGeneration) return;

  pendingOpen = null;
  setLoading(false);
  if (fragment) showEntryAnchor(renderer, fragment);
  else if (restorePosition) restoreDocumentPosition(restorePosition);
}

/** Scrolls to the anchor `id` of the open document itself, opening the blocks around it. */
function showEntryAnchor(renderer, id) {
  const target = entryAnchorScope
    ? document.getElementById(renderer.anchorElementId(id, entryAnchorScope))
    : null;
  if (!target || !elements.preview.contains(target)) {
    announce("This link's target is not in the document.");
    return;
  }
  revealElement(target);
  target.scrollIntoView({ block: "start" });
}

/** The user's macros compiled for KaTeX, compiled again only when their text changes. */
function documentMacros({ compileMacros }) {
  const preamble = typeof current?.macros === "string" ? current.macros : "";
  if (compiledMacros?.preamble !== preamble) compiledMacros = { preamble, macros: compileMacros(preamble) };
  return compiledMacros.macros;
}

/** Renders Markdown, or with `yamlView` lays out YAML; either way links and math get the same treatment. */
function renderInto(source, name, renderer, yamlView, payload, reload) {
  const macros = documentMacros(renderer);
  const renderMarkdown = (text, options) => renderer.renderMarkdown(text, { ...options, macros });
  if (!reload) {
    expandedKeys = new Set();
    outlines = new Map();
  }
  inputs = createInputIndex(payload);
  references = null;
  activeInput = null;
  setEmptyStateVisible(false);
  elements.preview.classList.toggle("yaml-document", Boolean(yamlView));
  if (yamlView) {
    yamlView.renderYaml(elements.preview, source, {
      markdown: (text) => renderMarkdown(text, { instanceId: ++renderInstance }),
      inline: (text) => renderer.renderMarkdownInline(text, { instanceId: ++renderInstance, macros }),
      links: current?.links,
      reload,
    });
    entryAnchorScope = null;
  } else {
    references = connectReferences(source, inputs, (text, file) => readFileOutline(renderer, text, file));
    entryAnchorScope = { documentId: null, instanceId: ++renderInstance };
    elements.preview.innerHTML = renderMarkdown(source, {
      ...entryAnchorScope,
      findReference: references.finder(inputs.rootId),
      contents: fileContents(renderer, inputs.rootId, source),
    });
  }
  elements.documentName.textContent = name;

  enhance(elements.preview, {
    fileId: inputs.rootId,
    ancestry: [inputs.rootId],
    keyPrefix: "",
    renderFile: (file, options) =>
      renderMarkdown(file.source, { ...options, contents: fileContents(renderer, file.id, source) }),
  });

  document.title = `${name} — ProofMD`;
  if (!reload) {
    announce(`${name} opened.`);
    window.scrollTo({ top: 0, behavior: "auto" });
  }
  scheduleCollapseControl();
}

function readFileOutline(renderer, text, file) {
  const known = outlines.get(file);
  if (known?.text === text) return known.outline;
  const outline = renderer.readOutline(text);
  outlines.set(file, { text, outline });
  return outline;
}

/** What a `\tableofcontents` in the file `file` lists; `source` is the text of the open document. */
function fileContents(renderer, file, source) {
  const textOf = (id) => (id === inputs.rootId ? source : inputs.files.get(id).source);
  return listContents(file, inputs, (id) => readFileOutline(renderer, textOf(id), id));
}

/** Adds link behavior and the files brought in to freshly rendered Markdown of the file `fileId`. */
function enhance(container, { fileId, ancestry, keyPrefix, renderFile }) {
  for (const link of container.querySelectorAll("a[href]")) {
    if (fileId !== inputs.rootId) link.dataset.sourceDocument = fileId;
    const href = link.getAttribute("href");
    const kind = linkKind(href);
    if (kind === "external") appendExternalLinkIcon(link);
    // In a saved page, a link to a document that is not in it is plain text.
    if (kind === "document" && host.isSavedPage && !host.canOpen(href, link.dataset.sourceDocument ?? null)) {
      link.removeAttribute("href");
    }
  }

  // The keys count steps blocks and files in this container only; a file's own are under its key.
  const stepsBlocks = [...container.querySelectorAll("details.statement-steps")];
  const files = [...container.querySelectorAll(".input-file")];
  stepsBlocks.forEach((steps, ordinal) => {
    keepOpenState(steps, `${keyPrefix}/steps:${ordinal}`);
    steps.addEventListener("toggle", scheduleMathTagLayout);
  });
  files.forEach((element, ordinal) => {
    bringIn(element, { fileId, ancestry, key: `${keyPrefix}/input:${ordinal}`, renderFile });
  });

  scheduleMathTagLayout();
}

/** Remembers whether the reader has `details` open, and reopens it after a new render. */
function keepOpenState(details, key) {
  if (expandedKeys.has(key)) details.open = true;
  details.addEventListener("toggle", () => {
    if (details.open) expandedKeys.add(key);
    else expandedKeys.delete(key);
  });
}

/** Opens every steps block and file that hides `element`. */
function revealElement(element) {
  for (let details = element.parentElement?.closest("details"); details; details = details.parentElement?.closest("details")) {
    if (elements.preview.contains(details)) details.open = true;
  }
}

function appendExternalLinkIcon(link) {
  const icon = document.createElementNS(SVG_NAMESPACE, "svg");
  icon.classList.add("external-link-icon");
  icon.setAttribute("viewBox", "0 0 16 16");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  const path = document.createElementNS(SVG_NAMESPACE, "path");
  path.setAttribute("d", "M9.5 2.5h4v4M13.25 2.75 7.5 8.5M12.5 9v3.5a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1H7");
  icon.append(path);

  const hint = document.createElement("span");
  hint.className = "visually-hidden";
  hint.textContent = " (opens in an external browser)";
  link.append(" ", icon, hint);
}

// Files brought in with \input ----------------------------------------------------------

/**
 * Shows a file in the frame `element` its `\input` line made: at once without a title, and
 * when it is first opened under one. `key` identifies this place, so a file brought in
 * twice opens and closes independently.
 */
function bringIn(element, { fileId, ancestry, key, renderFile }) {
  const path = element.dataset.inputPath;
  const file = findInput(inputs, fileId, path);
  const isCycle = file !== null && ancestry.includes(file.id);
  const content = document.createElement("div");
  content.className = "input-content";
  element.append(content);

  let loaded = false;
  const load = () => {
    if (loaded) return;
    loaded = true;
    if (!file || isCycle) {
      const message = document.createElement("p");
      message.className = "input-message";
      message.textContent = isCycle
        ? `${path} is already open around this place, so it cannot be shown inside itself.`
        : draft !== null && fileId === inputs.rootId
          ? `${path} was not found. A file named in unsaved text is shown once the text is saved.`
          : `${path} was not found.`;
      content.append(message);
      return;
    }
    content.dataset.inputFile = file.id;
    content.innerHTML = renderFile(file, {
      documentId: file.id,
      instanceId: ++renderInstance,
      findReference: references?.finder(file.id),
    });
    enhance(content, { fileId: file.id, ancestry: [...ancestry, file.id], keyPrefix: key, renderFile });
  };

  if (!file || isCycle) element.classList.add("is-error");
  if (element.tagName !== "DETAILS") {
    load();
    return;
  }

  inputLoaders.set(element, load);
  keepOpenState(element, key);
  if (element.open) load();
  element.addEventListener("toggle", () => {
    if (element.open) load();
    scheduleMathTagLayout();
    scheduleCollapseControl();
  });
}

function updateCollapseControl() {
  collapseFrame = null;
  const button = elements.collapseButton;
  const openFiles = [...elements.preview.querySelectorAll("details.input-file[open]")];
  const topbarBottom = elements.topbar.getBoundingClientRect().bottom;
  const readingLine = Math.min(
    Math.max(topbarBottom + 36, window.innerHeight * 0.36),
    Math.max(0, window.innerHeight - 36),
  );
  const index = activeInputIndex(
    openFiles.map((element) => element.getBoundingClientRect()),
    readingLine,
    window.innerHeight,
  );
  activeInput = index >= 0 ? openFiles[index] : null;
  button.hidden = !activeInput;
  if (activeInput) button.title = `Collapse ${activeInput.dataset.inputPath}`;
}

function scheduleCollapseControl() {
  collapseFrame ??= window.requestAnimationFrame(updateCollapseControl);
}

function collapseActiveInput() {
  const details = activeInput;
  if (!details?.open) return;

  const summary = details.querySelector(":scope > summary");
  activeInput = null;
  elements.collapseButton.hidden = true;
  details.open = false;
  summary.focus({ preventScroll: true });
  window.requestAnimationFrame(() => {
    summary.scrollIntoView({
      block: "center",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  });
}

function scheduleMathTagLayout() {
  mathLayoutFrame ??= window.requestAnimationFrame(() => {
    mathLayoutFrame = null;
    adjustMathTagLayout(elements.preview);
  });
}

// Reading position -------------------------------------------------------------------

function sourceRange(element) {
  const startLine = Number(element.dataset.sourceStartLine);
  const endLine = Number(element.dataset.sourceEndLine);
  return Number.isInteger(startLine) && Number.isInteger(endLine) && startLine >= 1 && endLine >= startLine
    ? { startLine, endLine }
    : null;
}

/**
 * The innermost blocks of the document itself. A file brought in has line numbers of its
 * own, so it counts as one block of the document.
 */
function documentSourceBlocks() {
  return [...elements.preview.querySelectorAll(SOURCE_BLOCK_SELECTOR)].filter(
    (element) =>
      !element.closest(".input-content") &&
      (element.matches(".input-file") || !element.querySelector(SOURCE_BLOCK_SELECTOR)),
  );
}

export function currentDocumentPosition() {
  const topbarBottom = elements.topbar.getBoundingClientRect().bottom;
  for (const element of documentSourceBlocks()) {
    const bounds = element.getBoundingClientRect();
    const range = sourceRange(element);
    if (range && bounds.height > 0 && bounds.bottom > topbarBottom) {
      return { sourceLine: range.startLine, offset: bounds.top, scrollY: Math.max(0, window.scrollY) };
    }
  }
  return { sourceLine: null, offset: 0, scrollY: Math.max(0, window.scrollY) };
}

export function restoreDocumentPosition(position) {
  if (!Number.isFinite(position?.scrollY) || position.scrollY < 0) return;

  let top = position.scrollY;
  if (Number.isInteger(position.sourceLine) && Number.isFinite(position.offset)) {
    // Blocks inside a closed steps block are not laid out and cannot anchor the position.
    const candidates = documentSourceBlocks()
      .map((element) => ({ element, range: sourceRange(element) }))
      .filter(({ element, range }) => range && element.getClientRects().length > 0);
    const anchor = chooseAnchor(candidates, position.sourceLine);
    if (anchor) top = window.scrollY + anchor.element.getBoundingClientRect().top - position.offset;
  }

  const maximum = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  window.scrollTo({ top: Math.min(maximum, Math.max(0, top)), behavior: "auto" });
}

/** Each visible document block's first source line and its top in page coordinates. */
export function documentBlockTops() {
  const tops = [];
  for (const element of documentSourceBlocks()) {
    const range = sourceRange(element);
    const bounds = element.getBoundingClientRect();
    if (range && bounds.height > 0) tops.push({ line: range.startLine, top: bounds.top + window.scrollY });
  }
  return tops;
}

/** The first source line of the document block that contains `node`, if any. */
export function sourceLineOf(node) {
  const element = node instanceof Element ? node : node?.parentElement;
  if (!element || !elements.preview.contains(element)) return null;
  // Outside every innermost block, such as on a statement block's border, the nearest
  // enclosing block of the document itself counts.
  const enclosing = element.closest(SOURCE_BLOCK_SELECTOR);
  const block = documentSourceBlocks().find((candidate) => candidate.contains(element)) ??
    (enclosing && !enclosing.closest(".input-content") ? enclosing : null);
  return block ? sourceRange(block)?.startLine ?? null : null;
}

// Selection --------------------------------------------------------------------------

const SELECTION_DELAY_MILLISECONDS = 200;
let selectionTimer = null;
let postedSelection = "null";

/** Tells the host what is selected once the selection has settled, and when it is gone. */
function scheduleSelectionPost() {
  window.clearTimeout(selectionTimer);
  selectionTimer = window.setTimeout(() => {
    const selection = contextId === null ? null : readSelection(elements.preview);
    const unsaved = draft !== null && draft !== current?.source;
    const fields = { contextId, selection: selection && { ...selection, unsaved } };
    const message = selection ? JSON.stringify(fields) : "null";
    if (message === postedSelection) return;
    postedSelection = message;
    post("selection-changed", fields);
  }, SELECTION_DELAY_MILLISECONDS);
}

// States -----------------------------------------------------------------------------

function setLoading(visible) {
  elements.viewerLoading.classList.toggle("is-visible", visible);
  elements.viewerLoading.setAttribute("aria-hidden", String(!visible));
}

function setEmptyStateVisible(visible) {
  elements.emptyState.hidden = !visible;
  elements.preview.hidden = visible;
}

export function showEmptyState() {
  ++renderGeneration;
  pendingOpen = null;
  jumpOrigins = [];
  contextId = null;
  current = null;
  draft = null;
  shownSource = null;
  inputs = createInputIndex(null);
  references = null;
  outlines = new Map();
  expandedKeys = new Set();
  activeInput = null;
  elements.collapseButton.hidden = true;
  elements.preview.replaceChildren();
  elements.preview.classList.remove("yaml-document");
  elements.documentName.textContent = "No document open";
  document.title = "ProofMD";
  setEmptyStateVisible(true);
  setLoading(false);
  window.scrollTo({ top: 0, behavior: "auto" });
}

function showRenderError(error) {
  setEmptyStateVisible(false);
  const message = document.createElement("p");
  message.className = "render-error";
  message.textContent = "This document could not be rendered.";
  elements.preview.replaceChildren(message);
  setLoading(false);
  announce(error instanceof Error ? error.message : "Rendering failed.");
}

// Links ------------------------------------------------------------------------------

/**
 * Every link click is handled here: the WebView itself only ever shows the viewer page.
 * Same-document fragments scroll, documents open through the host, and web and mail
 * addresses open in the system's apps.
 */
function handleLinkClick(event) {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!link || !elements.preview.contains(link) || event.defaultPrevented) return;

  const href = link.getAttribute("href");
  const kind = linkKind(href);
  const primary = event.type === "click" && event.button === 0;
  if (kind === "fragment" && primary) {
    let target = null;
    try {
      target = document.getElementById(decodeURIComponent(href.slice(1)));
    } catch {
      // A malformed fragment has no target.
    }
    event.preventDefault();
    if (target && elements.preview.contains(target)) {
      jumpFrom(link, () => {
        revealElement(target);
        target.scrollIntoView({ block: "start" });
      });
    } else {
      announce("This link's target is not in the document.");
    }
    return;
  }

  event.preventDefault();
  if (kind === "external") {
    post("open-external-link", { href });
  } else if (kind === "document" && primary) {
    post("open-markdown-link", {
      href,
      sourceDocument: link.dataset.sourceDocument ?? null,
      position: currentDocumentPosition(),
    });
  } else if (kind === "other" && primary) {
    announce("ProofMD cannot open this kind of link.");
  }
}

/** Runs `jump`, which moves to a target in the open document, so that the reader can return to `link`. */
function jumpFrom(link, jump) {
  jumpOrigins.push({ link, top: link.getBoundingClientRect().top, position: currentDocumentPosition() });
  jump();
}

/** Returns to where the last jump within the open document started; false if there was none. */
export function returnFromJump() {
  const origin = jumpOrigins.pop();
  if (!origin) return false;
  const { link, top, position } = origin;
  if (elements.preview.contains(link)) {
    // What the jump opened may have moved the link away from the remembered position.
    if (!link.getClientRects().length) revealElement(link);
    window.scrollBy({ top: link.getBoundingClientRect().top - top, behavior: "auto" });
  } else {
    restoreDocumentPosition(position);
  }
  return true;
}

// References by number, and entries of a table of contents --------------------------------

const REFERENCE_SELECTOR = ".reference, .contents-link";

const DRAG_DISTANCE = 3;
let pressedAt = null;

function handleReferenceClick(event) {
  const reference = event.target instanceof Element ? event.target.closest(REFERENCE_SELECTOR) : null;
  if (!reference || event.button !== 0) return;
  // Dragging within the reference, or clicking with Shift, selects text.
  const moved = pressedAt && Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y);
  if (event.shiftKey || (event.detail > 0 && moved > DRAG_DISTANCE)) return;
  // A reference in a title that folds must not fold it.
  event.preventDefault();
  followReference(reference);
}

function handleReferenceKey(event) {
  if (event.key !== "Enter" || !(event.target instanceof Element) || !event.target.matches(REFERENCE_SELECTOR)) return;
  event.preventDefault();
  followReference(event.target);
}

function followReference(reference) {
  const { referenceFile, referenceLabel, referenceEntry } = reference.dataset;
  const container = fileContent(referenceFile ?? null, reference);
  const selector = referenceEntry === undefined
    ? `[data-label="${referenceLabel}"]`
    : `[data-contents-entry="${referenceEntry}"]`;
  const [target] = container ? ownElements(container, selector) : [];
  if (!target) {
    announce("This reference's target is not in the document.");
    return;
  }
  jumpFrom(reference, () => {
    revealElement(target);
    // A formula is read with the text around it.
    target.scrollIntoView({ block: target.matches(".math-display") ? "center" : "start" });
    markArrival(target);
  });
}

/** The elements matching `selector` in a file's content, without those of files it brings in. */
function ownElements(container, selector) {
  const content = container === elements.preview ? null : container;
  return [...container.querySelectorAll(selector)].filter((element) => element.closest(".input-content") === content);
}

/**
 * The content of the file `file` in the document: the one around `from`, else one the reader
 * can see, else one already filled in, else the first place that brings the file in.
 */
function fileContent(file, from) {
  if (file === inputs.rootId) return elements.preview;
  for (let content = from.closest(".input-content"); content; content = content.parentElement.closest(".input-content")) {
    if (content.dataset.inputFile === file) return content;
  }
  const filled = [...elements.preview.querySelectorAll(".input-content")]
    .filter((content) => content.dataset.inputFile === file);
  if (filled.length) return filled.find((content) => content.getClientRects().length) ?? filled[0];

  let container = elements.preview;
  for (const position of references?.route(file) ?? []) {
    const frame = ownElements(container, ".input-file")[position];
    if (!frame) return null;
    inputLoaders.get(frame)?.();
    container = frame.querySelector(":scope > .input-content");
  }
  return container === elements.preview ? null : container;
}

/** Marks the target of a jump for a moment. */
function markArrival(target) {
  for (const marked of elements.preview.querySelectorAll(".is-arrival")) marked.classList.remove("is-arrival");
  // Reading a size lets the mark start again on a target that still has it.
  target.getBoundingClientRect();
  target.classList.add("is-arrival");
  target.addEventListener("animationend", () => target.classList.remove("is-arrival"), { once: true });
}

export function initDocumentView() {
  elements.preview.addEventListener("click", handleLinkClick);
  elements.preview.addEventListener("auxclick", handleLinkClick);
  elements.preview.addEventListener("mousedown", (event) => {
    pressedAt = { x: event.clientX, y: event.clientY };
  });
  elements.preview.addEventListener("click", handleReferenceClick);
  elements.preview.addEventListener("keydown", handleReferenceKey);
  document.addEventListener("selectionchange", scheduleSelectionPost);
  elements.collapseButton.addEventListener("click", collapseActiveInput);
  window.addEventListener("scroll", scheduleCollapseControl, { passive: true });
  window.addEventListener("resize", () => {
    scheduleCollapseControl();
    scheduleMathTagLayout();
  });
  document.fonts?.ready.then(scheduleMathTagLayout);
  // Paper shows every step and every file, including those inside a file just opened.
  window.addEventListener("beforeprint", () => {
    openedForPrint = [];
    for (;;) {
      const closed = elements.preview.querySelectorAll(
        "details.statement-steps:not([open]), details.input-file:not([open])",
      );
      if (!closed.length) break;
      for (const details of closed) {
        inputLoaders.get(details)?.();
        details.open = true;
        openedForPrint.push(details);
      }
    }
  });
  window.addEventListener("afterprint", () => {
    for (const details of openedForPrint) details.open = false;
    openedForPrint = [];
  });
}
