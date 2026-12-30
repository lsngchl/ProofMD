/** What the viewer runs in: ProofMD's WebView2, or its stand-in in a saved HTML page (see saved-page-host.js). */
export const host = window.savedPageHost ?? window.chrome.webview;

const byId = (id) => document.getElementById(id);

export const elements = {
  collapseButton: byId("collapseButton"),
  copySourceButton: byId("copySourceButton"),
  documentName: byId("documentName"),
  dropOverlay: byId("dropOverlay"),
  editButton: byId("editButton"),
  editorCloseButton: byId("editorCloseButton"),
  editorPane: byId("editorPane"),
  editorSaveButton: byId("editorSaveButton"),
  editorStatus: byId("editorStatus"),
  editorText: byId("editorText"),
  emptyState: byId("emptyState"),
  keyGuideButton: byId("keyGuideButton"),
  keyGuideCloseButton: byId("keyGuideCloseButton"),
  keyGuidePanel: byId("keyGuidePanel"),
  macrosButton: byId("macrosButton"),
  openButton: byId("openButton"),
  preview: byId("preview"),
  saveHtmlButton: byId("saveHtmlButton"),
  status: byId("status"),
  themeButton: byId("themeButton"),
  topbar: document.querySelector(".topbar"),
  viewerLoading: byId("viewerLoading"),
};

export function post(type, fields = {}) {
  host.postMessage({ type, ...fields });
}

/** Speaks a short status through the polite live region. */
export function announce(message) {
  elements.status.textContent = "";
  window.setTimeout(() => {
    elements.status.textContent = message;
  }, 10);
}

/** Resolves after the browser has painted the current state. */
export function waitForPaint() {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => window.requestAnimationFrame(resolve));
  });
}
