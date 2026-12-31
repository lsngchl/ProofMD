import { placePopup } from "./position.js";
import { elements } from "./ui.js";

/**
 * Shows a statement a reference names in a bubble over the text, as wide as the text and above
 * the reference, so that the reader keeps the place. A reference inside it shows its statement in
 * the same bubble, and Backspace returns to the one before.
 */

let popup = null;
// What is shown, and before it what the reader came from: `{ anchor, line, title, content, onGo }`.
let trail = [];
let onShow = () => {};

export function initStatementPopup({ onClick, onKeyDown, onMouseDown, onContentShown }) {
  onShow = onContentShown;
  popup = document.createElement("aside");
  popup.className = "statement-popup";
  popup.setAttribute("role", "dialog");
  popup.tabIndex = -1;
  popup.hidden = true;
  popup.innerHTML = `
    <div class="statement-popup-header">
      <span class="statement-popup-title"></span>
      <button class="quiet-button statement-popup-go" type="button">Go to</button>
      <button class="statement-popup-close" type="button" aria-label="Close">×</button>
    </div>
    <div class="statement-popup-body markdown-body"></div>
    <span class="statement-popup-pointer" aria-hidden="true"></span>`;
  elements.preview.after(popup);

  popup.querySelector(".statement-popup-go").addEventListener("click", () => {
    const { onGo } = trail.at(-1);
    closeStatementPopup();
    onGo();
  });
  popup.querySelector(".statement-popup-close").addEventListener("click", () => closeStatementPopup({ returnFocus: true }));
  popup.addEventListener("mousedown", onMouseDown);
  popup.addEventListener("click", onClick);
  popup.addEventListener("keydown", onKeyDown);
  document.addEventListener("mousedown", (event) => {
    if (popup.hidden || popup.contains(event.target)) return;
    // Pressing another reference shows its statement instead.
    if (!(event.target instanceof Element && event.target.closest(".reference"))) closeStatementPopup();
  });
  window.addEventListener("resize", place);
}

export const isInStatementPopup = (element) => popup.contains(element);

/** The reference in the document that the bubble belongs to, or null when none is shown. */
export const statementPopupAnchor = () => trail[0]?.anchor ?? null;

/**
 * Shows `content` for the reference `reference`, at the line of it that holds `clientY`. `title` tells where
 * the statement is, and `onGo` leads there.
 */
export function showStatementPopup(reference, { clientY, title, content, onGo }) {
  const nested = popup.contains(reference);
  if (!nested) trail = [];
  const rectangles = nested ? [] : [...reference.getClientRects()];
  const line = Math.max(0, rectangles.findIndex(({ bottom }) => clientY <= bottom));
  trail.push({ anchor: nested ? null : reference, line, title, content, onGo });
  show();
}

function show() {
  const { title, content } = trail.at(-1);
  popup.hidden = false;
  popup.setAttribute("aria-label", title);
  popup.querySelector(".statement-popup-title").textContent = title;
  const body = popup.querySelector(".statement-popup-body");
  body.replaceChildren(content);
  body.scrollTop = 0;
  onShow(body);
  place();
  popup.focus({ preventScroll: true });
}

function place() {
  if (!popup || popup.hidden) return;
  const { anchor, line } = trail[0];
  const lines = anchor.getClientRects();
  const target = lines[line] ?? lines[0];
  if (!target) {
    closeStatementPopup();
    return;
  }
  const frame = popup.offsetParent.getBoundingClientRect();
  const text = elements.preview.getBoundingClientRect();
  const { paddingLeft, paddingRight } = window.getComputedStyle(elements.preview);
  const left = text.left + parseFloat(paddingLeft);
  popup.style.left = `${left - frame.left}px`;
  popup.style.width = `${text.right - parseFloat(paddingRight) - left}px`;
  popup.style.maxHeight = "none";

  const { isAbove, maxHeight } = placePopup({
    target,
    height: popup.offsetHeight,
    top: elements.topbar.getBoundingClientRect().bottom,
    bottom: window.innerHeight,
  });
  popup.style.maxHeight = `${maxHeight}px`;
  popup.classList.toggle("is-below", !isAbove);
  popup.style.top = isAbove ? "auto" : `${target.bottom - frame.top}px`;
  popup.style.bottom = isAbove ? `${frame.bottom - target.top}px` : "auto";
  popup.style.setProperty("--pointer", `${(target.left + target.right) / 2 - left}px`);
}

/** Closes the bubble; false if none was shown. */
export function closeStatementPopup({ returnFocus = false } = {}) {
  if (!popup || popup.hidden) return false;
  const { anchor } = trail[0];
  popup.hidden = true;
  popup.querySelector(".statement-popup-body").replaceChildren();
  trail = [];
  if (returnFocus) anchor.focus({ preventScroll: true });
  return true;
}

/** Returns to the statement shown before, or to the text; false if no bubble is shown. */
export function returnFromStatementPopup() {
  if (trail.length < 2) return closeStatementPopup({ returnFocus: true });
  trail.pop();
  show();
  return true;
}
