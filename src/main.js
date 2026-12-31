import "./styles.css";
import "katex/dist/katex.min.css";
import {
  initDocumentView,
  openDocument,
  reloadDocument,
  returnFromJump,
  showEmptyState,
  updateRelatedDocuments,
} from "./document-view.js";
import {
  editorClosedByHost,
  editorDocumentClosed,
  editorDocumentOpened,
  editorDocumentReloaded,
  editorDocumentSaved,
  initEditorView,
  saveEditor,
  toggleEditor,
} from "./editor-view.js";
import { closeStatementPopup, returnFromStatementPopup } from "./statement-popup.js";
import { announce, elements, host, post, waitForPaint } from "./ui.js";

const THEME_STORAGE_KEY = "proofmd-theme";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  elements.themeButton.textContent = theme === "dark" ? "Light" : "Dark";
  elements.themeButton.setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} theme`);
}

// Follows the operating system until the user picks a theme explicitly.
function initialTheme() {
  const saved = savedTheme();
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// A browser may refuse storage to a saved HTML page.
function savedTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // The theme then lasts until the page is closed.
  }
}

function setKeyGuideOpen(open) {
  elements.keyGuidePanel.hidden = !open;
  elements.keyGuideButton.setAttribute("aria-expanded", String(open));
}

function isEditable(target) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

function handleKey(event) {
  if (event.ctrlKey) {
    handleCtrlKey(event);
    return;
  }
  const plain = !event.repeat && !event.metaKey && !event.altKey;

  if (event.key === "Escape" && !elements.keyGuidePanel.hidden) {
    event.preventDefault();
    setKeyGuideOpen(false);
  } else if (event.key === "Escape" && closeStatementPopup({ returnFocus: true })) {
    event.preventDefault();
  } else if (plain && (event.key === "Backspace" || event.key === ",") &&
      elements.keyGuidePanel.hidden && !isEditable(event.target)) {
    event.preventDefault();
    if (!returnFromStatementPopup() && !returnFromJump()) post("go-back");
  }
}

// Other Ctrl shortcuts (find, copy, paste, undo, print) belong to the WebView.
function handleCtrlKey(event) {
  if (host.isSavedPage || event.altKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if (key === "o") {
    event.preventDefault();
    post("open-file-dialog");
  } else if (key === "e") {
    event.preventDefault();
    if (!event.repeat) toggleEditor();
  } else if (key === "s") {
    event.preventDefault();
    saveEditor();
  }
}

let htmlSavedTimer = null;

function showHtmlSaved() {
  elements.saveHtmlButton.textContent = "Saved";
  announce("The document was saved as HTML.");
  window.clearTimeout(htmlSavedTimer);
  htmlSavedTimer = window.setTimeout(() => {
    elements.saveHtmlButton.textContent = "Save as HTML";
  }, 1600);
}

function setDropOverlay(visible) {
  elements.dropOverlay.classList.toggle("is-visible", visible);
  elements.dropOverlay.setAttribute("aria-hidden", String(!visible));
}

initDocumentView();
initEditorView();
applyTheme(initialTheme());

elements.themeButton.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  saveTheme(next);
});
elements.openButton.addEventListener("click", () => post("open-file-dialog"));
elements.keyGuideButton.addEventListener("click", () => setKeyGuideOpen(elements.keyGuidePanel.hidden));
elements.keyGuideCloseButton.addEventListener("click", () => setKeyGuideOpen(false));
elements.saveHtmlButton.addEventListener("click", () => post("save-html"));
elements.macrosButton.addEventListener("click", () => {
  setKeyGuideOpen(false);
  post("open-macros-file");
});
document.addEventListener("click", (event) => {
  if (!elements.keyGuidePanel.hidden &&
      !elements.keyGuidePanel.contains(event.target) &&
      !elements.keyGuideButton.contains(event.target)) {
    setKeyGuideOpen(false);
  }
});
document.addEventListener("keydown", handleKey);

// Only dragged files open documents; dragged text belongs to the editor.
const isFileDrag = (event) => !host.isSavedPage && event.dataTransfer?.types.includes("Files") === true;
for (const eventName of ["dragenter", "dragover"]) {
  window.addEventListener(eventName, (event) => {
    if (!isFileDrag(event)) return;
    event.preventDefault();
    setDropOverlay(true);
  });
}
window.addEventListener("dragleave", (event) => {
  if (event.relatedTarget === null) setDropOverlay(false);
});
window.addEventListener("drop", (event) => {
  if (!isFileDrag(event)) return;
  event.preventDefault();
  setDropOverlay(false);
  const file = event.dataTransfer?.files?.[0];
  if (file) host.postMessageWithAdditionalObjects({ type: "open-dropped-file" }, [file]);
});

host.addEventListener("message", async ({ data: message }) => {
  switch (message?.type) {
    case "open-markdown":
      openDocument(message);
      editorDocumentOpened(message);
      elements.saveHtmlButton.disabled = false;
      break;
    case "reload-markdown":
      reloadDocument(message);
      editorDocumentReloaded(message);
      break;
    case "related-documents-changed":
      updateRelatedDocuments(message);
      break;
    case "document-saved":
      editorDocumentSaved(message);
      break;
    case "editor-closed":
      editorClosedByHost(message);
      break;
    case "html-saved":
      showHtmlSaved();
      break;
    case "show-empty-state":
      showEmptyState();
      editorDocumentClosed();
      elements.saveHtmlButton.disabled = true;
      break;
    case "host-window-visible":
      await waitForPaint();
      post("viewer-window-painted");
      break;
  }
});

// The window stays hidden until this first paint, then shows the loading state until the
// host sends a document or asks for the empty state.
waitForPaint().then(() => post("viewer-shell-painted"));
