// The help overlay: a dialog listing every key (rows come from helpLogic.ts). It is modal:
// Tab stays inside it, Esc (or the Close button, or a click outside) closes it, and focus goes
// back to whatever opened it. Text goes in through textContent only.

import { HAND_ROWS, HELP_ROWS, keyLabel } from "./helpLogic";

export type HelpOverlay = {
  /** Removes the overlay (safe to call twice). Calls `onClose` once. */
  close(): void;
};

const FOCUSABLE = "button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])";

export function openHelp(host: HTMLElement, onClose: () => void): HelpOverlay {
  const previousFocus =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;

  const backdrop = document.createElement("div");
  backdrop.className = "help-backdrop";
  const box = document.createElement("div");
  box.className = "help-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", "help-title");

  const title = document.createElement("h2");
  title.className = "help-title";
  title.id = "help-title";
  title.textContent = "Help";

  const list = document.createElement("dl");
  list.className = "help-list";
  for (const row of HELP_ROWS) {
    const dt = document.createElement("dt");
    for (const k of row.keys) {
      const kbd = document.createElement("kbd");
      kbd.textContent = keyLabel(k);
      dt.append(kbd);
    }
    const dd = document.createElement("dd");
    dd.textContent = row.does;
    list.append(dt, dd);
  }

  // The camera gestures (spec-explorer.md section 4.4): every one of them has a key or mouse equivalent.
  const handTitle = document.createElement("h3");
  handTitle.className = "help-subtitle";
  handTitle.textContent = "With the camera on";
  const hands = document.createElement("dl");
  hands.className = "help-list";
  for (const row of HAND_ROWS) {
    const dt = document.createElement("dt");
    dt.textContent = row.gesture;
    const dd = document.createElement("dd");
    dd.textContent = row.does;
    hands.append(dt, dd);
  }

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "Close";

  box.append(title, list, handTitle, hands, closeBtn);
  backdrop.append(box);
  host.append(backdrop);
  closeBtn.focus();

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKey, true);
    backdrop.remove();
    previousFocus?.focus();
    onClose();
  };

  // Capture phase on the document: runs before the explorer's own key handler, so Esc closes the
  // help instead of walking up a level, and no other key reaches the map while the dialog is open.
  function onKey(e: KeyboardEvent): void {
    if (e.key === "Escape" || e.key === "?") {
      e.preventDefault();
      e.stopImmediatePropagation();
      close();
      return;
    }
    if (e.key === "Tab") {
      // Focus trap: wrap around inside the dialog.
      const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      if (!box.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
      return;
    }
    // Enter / Space on the Close button must still press it; everything else is kept from the map.
    if (e.target === closeBtn && (e.key === "Enter" || e.key === " ")) return;
    e.stopImmediatePropagation();
  }
  document.addEventListener("keydown", onKey, true);

  closeBtn.addEventListener("click", close);
  backdrop.addEventListener("mousedown", (e) => {
    if (e.target === backdrop) close();
  });

  return { close };
}
