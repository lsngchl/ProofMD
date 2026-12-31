/**
 * Stands in for the app in a saved HTML page. The page holds its documents as the app would send
 * them, and this module answers the viewer's messages from them, so that the page looks and behaves
 * like the document in ProofMD. The browser's Back button works like Backspace.
 */
import { findSavedDocument, relatedDocuments } from "./saved-documents.js";

const { macros, documents } = JSON.parse(document.getElementById("savedDocuments").textContent);
const listeners = [];
let open = documents[0];
let contextId = 0;

function show(next, { fragment = null, reference = null, restorePosition = null } = {}) {
  open = next;
  const message = {
    type: "open-markdown", contextId: ++contextId, revision: 1, macros, ...next,
    related: relatedDocuments(documents, next), fragment, reference, restorePosition,
  };
  for (const listener of listeners) listener({ data: message });
}

/** Shows the document a history entry names, where the reader left it. */
function showEntry(state) {
  const entry = documents.find(({ path }) => path === state?.path) ?? documents[0];
  show(entry, { restorePosition: state?.position ?? null });
}

function openLink({ href, sourceDocument, position, reference = null }) {
  const target = findSavedDocument(documents, open.path, sourceDocument, href);
  if (!target) return;
  if (target.document !== open) {
    const depth = window.history.state?.depth ?? 0;
    window.history.replaceState({ path: open.path, depth, position }, "");
    window.history.pushState({ path: target.document.path, depth: depth + 1 }, "");
  }
  show(target.document, { fragment: target.fragment, reference });
}

window.savedPageHost = {
  /** Only what a reader needs works in a saved page: no editing, opening, or dropping of files. */
  isSavedPage: true,
  canOpen: (href, sourceDocument) => findSavedDocument(documents, open.path, sourceDocument, href) !== null,
  addEventListener: (_type, listener) => listeners.push(listener),
  postMessage(message) {
    switch (message.type) {
      case "viewer-shell-painted":
        showEntry(window.history.state);
        break;
      case "open-markdown-link":
        openLink(message);
        break;
      case "open-external-link":
        window.open(message.href, "_blank", "noopener");
        break;
      case "go-back":
        if (window.history.state?.depth > 0) window.history.back();
        break;
    }
  },
};

document.documentElement.dataset.savedPage = "";
window.history.scrollRestoration = "manual";
window.addEventListener("popstate", ({ state }) => showEntry(state));
