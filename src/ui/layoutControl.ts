// The layout switch at the bottom right, beside the status line (spec-layouts.md section 8): Procedural / Direct ↓ / Direct →.
//
// It is an ARIA "radiogroup": three buttons with role="radio", exactly one checked. Only the
// checked one is in the Tab order ("roving tabindex"); the arrow keys move between them and
// select as they go, like native radio buttons. The `v` key (handled in app.ts) cycles too.

import type { Layout } from "../core/types";

const ORDER: readonly Layout[] = ["procedural", "down", "right"];

/** The next layout for the `v` key: procedural -> down -> right -> procedural. */
export function nextLayout(l: Layout): Layout {
  return ORDER[(ORDER.indexOf(l) + 1) % ORDER.length] as Layout;
}

/** The button text. */
export function layoutLabel(l: Layout): string {
  return l === "procedural" ? "Procedural" : l === "down" ? "Direct ↓" : "Direct →";
}

/** The short text shown on the button (the top bar is crowded); the full label is its name. */
function shortLabel(l: Layout): string {
  return l === "procedural" ? "Proc" : l === "down" ? "↓" : "→";
}

/** What the status line / screen reader says after a switch. */
export function layoutAnnouncement(l: Layout): string {
  return l === "procedural"
    ? "Layout: procedural"
    : l === "down"
      ? "Layout: direct, top-down"
      : "Layout: direct, left-to-right";
}

export type LayoutControl = {
  /** Shows `l` as checked (without calling onChange). */
  set(l: Layout): void;
};

/** Adds the switch to `host` (the panels layer). `onChange` runs when the user picks another layout. */
export function mountLayoutControl(
  host: HTMLElement,
  initial: Layout,
  handlers: { onChange(l: Layout): void },
): LayoutControl {
  const group = document.createElement("div");
  group.className = "layout-switch";
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", "Layout");

  let current = initial;
  const buttons = ORDER.map((l) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tool-btn layout-option";
    b.setAttribute("role", "radio");
    b.dataset["layout"] = l;
    b.textContent = shortLabel(l);
    b.setAttribute("aria-label", layoutLabel(l)); // what screen readers (and tests) see
    b.title = `Layout: ${layoutLabel(l)} (v)`;
    b.addEventListener("click", () => pick(l));
    group.append(b);
    return b;
  });

  const show = (l: Layout): void => {
    current = l;
    buttons.forEach((b, i) => {
      const on = ORDER[i] === l;
      b.setAttribute("aria-checked", String(on));
      b.tabIndex = on ? 0 : -1;
    });
  };
  const pick = (l: Layout): void => {
    if (l === current) return;
    show(l);
    handlers.onChange(l);
  };

  group.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+Left is the browser's Back
    const step =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? 1
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation(); // the arrows must not walk the player while the switch has focus
    const next = ORDER[(ORDER.indexOf(current) + step + ORDER.length) % ORDER.length] as Layout;
    pick(next);
    buttons[ORDER.indexOf(next)]?.focus();
  });

  show(initial);
  host.append(group);
  return { set: show };
}
