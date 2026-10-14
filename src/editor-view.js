import {
  applySavedDocument,
  currentDocumentPosition,
  documentBlockTops,
  openDocumentState,
  restoreDocumentPosition,
  showDraft,
  sourceLineOf,
} from "./document-view.js";
import { lineStartIndex, normalizeNewlines } from "./editor-text.js";
import { mapPosition, monotonicPairs } from "./scroll-sync.js";
import { announce, elements, post } from "./ui.js";

const PREVIEW_DELAY_MILLISECONDS = 150;
// The host widens the window when the editor opens and narrows it when it closes; the
// reading position is kept through the resizes that follow within this time.
const LAYOUT_SETTLE_MILLISECONDS = 800;
// A programmatic scroll of one side is not echoed back to the other within this time.
const SYNC_ECHO_MILLISECONDS = 120;
const COPIED_FEEDBACK_MILLISECONDS = 1500;

let editing = false;
let contextId = null;
// The document as last read or saved, which tells whether there are unsaved changes,
// and the revision the editor's text is based on. The two revisions differ once the
// file changed on disk under unsaved text; saving then asks before replacing it.
let saved = "";
let savedRevision = null;
let revision = null;
let previewTimer = null;
let layoutPosition = null;
let layoutSettleUntil = 0;

const text = () => elements.editorText.value;
const isDirty = () => editing && text() !== saved;

// Opening and closing ------------------------------------------------------------------

export function toggleEditor() {
  if (editing) {
    closeEditor();
  } else {
    openEditor();
  }
}

function openEditor() {
  const state = openDocumentState();
  if (!state) return;

  const position = currentDocumentPosition();
  editing = true;
  loadDocument(state);
  const editor = elements.editorText;
  editor.focus({ preventScroll: true });
  const index = lineStartIndex(text(), position.sourceLine ?? 1);
  editor.setSelectionRange(index, index);
  setPaneVisible(true, position);
}

/** Closes at once without unsaved text; otherwise the host asks and answers `editor-closed`. */
function closeEditor() {
  if (!editing) return;
  if (isDirty()) {
    post("close-editor", { contextId });
  } else {
    finishClosing();
  }
}

function finishClosing() {
  const position = currentDocumentPosition();
  editing = false;
  window.clearTimeout(previewTimer);
  post("editor-draft", { contextId, source: null, revision });
  setPaneVisible(false, position);
  showDraft(null);
}

function setPaneVisible(visible, position) {
  elements.editorPane.hidden = !visible;
  document.body.classList.toggle("is-editing", visible);
  elements.editButton.setAttribute("aria-pressed", String(visible));
  post("editor-visibility", { open: visible });
  updateStatus();
  layoutPosition = position;
  layoutSettleUntil = performance.now() + LAYOUT_SETTLE_MILLISECONDS;
  handleLayoutChange();
}

/** After the pane or window changed size: the document keeps its place, the editor follows. */
function handleLayoutChange() {
  document.documentElement.style.setProperty(
    "--editor-top",
    `${Math.max(0, elements.topbar.getBoundingClientRect().bottom)}px`,
  );
  if (layoutPosition && performance.now() < layoutSettleUntil) restoreDocumentPosition(layoutPosition);
  if (editing) syncScroll("preview");
}

function loadDocument(state) {
  contextId = state.contextId;
  setSaved(state.source, state.revision);
  revision = savedRevision;
  elements.editorText.value = saved;
}

function setSaved(source, sourceRevision) {
  saved = normalizeNewlines(source);
  savedRevision = sourceRevision;
}

// Editing ------------------------------------------------------------------------------

function updateStatus() {
  const dirty = isDirty();
  elements.editorStatus.textContent = !dirty
    ? "No unsaved changes"
    : revision !== savedRevision
      ? "Unsaved changes · file changed on disk"
      : "Unsaved changes";
  elements.editorPane.classList.toggle("is-dirty", dirty);
  elements.editorSaveButton.disabled = !dirty;
}

/** Tells the host about the unsaved text, or that the text matches the file again. */
function postDraft() {
  if (!isDirty()) revision = savedRevision;
  post("editor-draft", { contextId, source: isDirty() ? text() : null, revision });
}

function handleInput() {
  postDraft();
  updateStatus();
  schedulePreview();
}

/** Renders the editor's text shortly after typing stops, aligned with the editor. */
function schedulePreview() {
  window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(async () => {
    await showDraft(isDirty() ? text() : null);
    if (editing) syncScroll("editor");
  }, PREVIEW_DELAY_MILLISECONDS);
}

export function saveEditor() {
  if (isDirty()) post("save-document", { contextId, source: text(), revision });
}

let copiedTimer = null;

/** Copies the Markdown source: the editor's text while it is open, otherwise the file's. */
async function copySource() {
  const source = editing ? text() : openDocumentState()?.source;
  if (typeof source !== "string") return;
  try {
    await navigator.clipboard.writeText(source);
  } catch {
    // Without the asynchronous clipboard, copy through a selection.
    const scratch = Object.assign(document.createElement("textarea"), { value: source, readOnly: true });
    scratch.style.position = "fixed";
    scratch.style.opacity = "0";
    document.body.append(scratch);
    scratch.select();
    const copied = document.execCommand("copy");
    scratch.remove();
    if (!copied) {
      announce("The source could not be copied.");
      return;
    }
  }

  const button = elements.copySourceButton;
  button.textContent = "Copied";
  announce("Source copied.");
  window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    button.textContent = "Copy source";
  }, COPIED_FEEDBACK_MILLISECONDS);
}

function handleEditorKey(event) {
  // Tab indents instead of leaving the editor; insertText keeps it undoable.
  if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey) {
    event.preventDefault();
    document.execCommand("insertText", false, "  ");
  }
}

// Scroll synchronization ---------------------------------------------------------------

let mirror = null;
let measuredText = null;
let measuredWidth = 0;
let lineTops = [];
let syncFrame = null;
let syncFrom = null;
let echoSide = null;
let echoUntil = 0;

/** The top of every source line inside the editor, measured in a hidden copy of it. */
function editorLineTops() {
  const editor = elements.editorText;
  if (measuredText === text() && measuredWidth === editor.clientWidth) return lineTops;

  mirror ??= document.body.appendChild(
    Object.assign(document.createElement("div"), { className: "editor-text editor-mirror", ariaHidden: "true" }),
  );
  mirror.style.width = `${editor.clientWidth}px`;
  mirror.replaceChildren(
    ...text().split("\n").map((line) => {
      const element = document.createElement("div");
      element.textContent = line || "​";
      return element;
    }),
  );
  lineTops = [...mirror.children].map((element) => element.offsetTop);
  measuredText = text();
  measuredWidth = editor.clientWidth;
  return lineTops;
}

/** Scroll positions of the editor and the document that show the same source line on top. */
function scrollPairs() {
  const editor = elements.editorText;
  const tops = editorLineTops();
  const topbar = elements.topbar.getBoundingClientRect().bottom;
  const pairs = [{ editor: 0, preview: 0 }];
  for (const { line, top } of documentBlockTops()) {
    if (line <= tops.length) pairs.push({ editor: tops[line - 1], preview: top - topbar });
  }
  pairs.push({
    editor: editor.scrollHeight - editor.clientHeight,
    preview: document.documentElement.scrollHeight - window.innerHeight,
  });
  return monotonicPairs(pairs);
}

/** Scrolls the other side to match `from` ("editor" or "preview"). */
function syncScroll(from) {
  if (!editing) return;
  const editor = elements.editorText;
  const pairs = scrollPairs();
  if (from === "editor") {
    const maximum = document.documentElement.scrollHeight - window.innerHeight;
    const target = clamp(mapPosition(pairs, editor.scrollTop, "editor", "preview"), maximum);
    if (target !== null && Math.abs(target - window.scrollY) >= 1) {
      markEcho("preview");
      window.scrollTo({ top: target, behavior: "auto" });
    }
  } else {
    const maximum = editor.scrollHeight - editor.clientHeight;
    const target = clamp(mapPosition(pairs, window.scrollY, "preview", "editor"), maximum);
    if (target !== null && Math.abs(target - editor.scrollTop) >= 1) {
      markEcho("editor");
      editor.scrollTop = target;
    }
  }
}

function clamp(value, maximum) {
  return value === null ? null : Math.min(Math.max(0, maximum), Math.max(0, value));
}

function markEcho(side) {
  echoSide = side;
  echoUntil = performance.now() + SYNC_ECHO_MILLISECONDS;
}

function handleScroll(side) {
  if (!editing) return;
  if (echoSide === side && performance.now() < echoUntil) return;
  syncFrom = side;
  syncFrame ??= window.requestAnimationFrame(() => {
    syncFrame = null;
    syncScroll(syncFrom);
  });
}

/** Double-clicking the document puts the caret on that block's source line. */
function handlePreviewDoubleClick(event) {
  const line = editing ? sourceLineOf(event.target) : null;
  if (!line) return;
  const editor = elements.editorText;
  const index = lineStartIndex(text(), line);
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(index, index);
  syncScroll("preview");
}

// Host messages ------------------------------------------------------------------------

/** After the host opened a document: an open editor switches to it. */
export function editorDocumentOpened() {
  elements.editButton.disabled = !openDocumentState();
  elements.copySourceButton.disabled = !openDocumentState();
  if (!editing) return;
  loadDocument(openDocumentState());
  updateStatus();
  elements.editorText.setSelectionRange(0, 0);
  elements.editorText.scrollTop = 0;
}

/**
 * After the file changed on disk: an editor without unsaved text takes the new text,
 * one with unsaved text keeps it, and saving will ask before replacing the file.
 */
export function editorDocumentReloaded(message) {
  if (!editing || message.contextId !== contextId || typeof message.source !== "string") return;
  const wasDirty = isDirty();
  setSaved(message.source, message.revision);
  if (!wasDirty && text() !== saved) {
    const editor = elements.editorText;
    const { selectionStart, selectionEnd, scrollTop } = editor;
    editor.value = saved;
    editor.setSelectionRange(Math.min(selectionStart, saved.length), Math.min(selectionEnd, saved.length));
    editor.scrollTop = scrollTop;
  }
  postDraft();
  updateStatus();
  schedulePreview();
}

export function editorDocumentSaved(message) {
  if (!applySavedDocument(message) || !editing) return;
  // Text typed while the save was under way stays unsaved, now based on the saved text.
  setSaved(message.source, message.revision);
  revision = savedRevision;
  postDraft();
  updateStatus();
  schedulePreview();
  announce("Saved.");
}

export function editorClosedByHost(message) {
  if (editing && message.contextId === contextId) finishClosing();
}

export function editorDocumentClosed() {
  elements.editButton.disabled = true;
  elements.copySourceButton.disabled = true;
  if (editing) finishClosing();
}

export function initEditorView() {
  const editor = elements.editorText;
  editor.addEventListener("input", handleInput);
  editor.addEventListener("keydown", handleEditorKey);
  editor.addEventListener("scroll", () => handleScroll("editor"), { passive: true });
  window.addEventListener("scroll", () => handleScroll("preview"), { passive: true });
  elements.preview.addEventListener("dblclick", handlePreviewDoubleClick);
  elements.editButton.addEventListener("click", toggleEditor);
  elements.editorSaveButton.addEventListener("click", saveEditor);
  elements.editorCloseButton.addEventListener("click", closeEditor);
  elements.copySourceButton.addEventListener("click", copySource);
  window.addEventListener("resize", handleLayoutChange);
}
