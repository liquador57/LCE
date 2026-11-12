// The DOM around the map: top bar with breadcrumb, details + code side panel, legend, minimap
// canvas, the accessibility list and the screen-reader announcer. What the panels SAY is decided
// by panelsLogic.ts / a11y.ts (pure, unit tested); this file only builds and updates elements.
//
// Everything that came from the explored repo (paths, file text, names) goes in through
// textContent, never innerHTML: a repo is untrusted input.

import { GLYPHS } from "../render/glyphs";
import type { A11yItem } from "./a11y";
import { currentTheme, mountContrastToggle, onThemeChange } from "./theme";
import {
  describeTarget,
  lineBeyondMessage,
  sliceCode,
  CODE_LINE_LIMIT,
  type BreadcrumbSegment,
  type DetailsTarget,
  type LegendEntry,
} from "./panelsLogic";

export const MINIMAP_SIZE = 180;
/** Below this viewport width the side panel is a bottom sheet that starts closed. */
const NARROW_PX = 720;

export type PanelHandlers = {
  onBack(): void;
  /** A breadcrumb segment was clicked: go up to the level at this depth. */
  onJump(depth: number): void;
  /** The "Help" button was pressed (the explorer opens the help overlay). */
  onHelp(): void;
};

export interface Panels {
  /** The element every panel lives in (position: fixed overlay on top of the map canvas). */
  readonly layer: HTMLElement;
  readonly minimapCanvas: HTMLCanvasElement;
  /** The top bar's right-hand button group (share.ts adds the seed controls to it). */
  readonly toolbar: HTMLElement;
  /** `features` is a list of label / value rows (signals); nothing renders when it is empty or missing. */
  showDetails(target: DetailsTarget, features?: readonly [string, string][]): void;
  /** Shows file text with line numbers; `line` (1-based) is scrolled into view and highlighted. */
  showCode(path: string, text: string, line?: number): void;
  /** Replaces the code view with a short message ("Binary file — no preview.", or a hint). */
  showCodeMessage(path: string, message: string): void;
  clearCode(): void;
  setBreadcrumb(segments: readonly BreadcrumbSegment[]): void;
  setLegend(entries: readonly LegendEntry[]): void;
  setA11yList(items: readonly A11yItem[]): void;
  /** The visible status line plus the aria-live announcer. */
  say(text: string): void;
  /** Announcer only (for changes the status line already shows another way). */
  announce(text: string): void;
  toggleLegend(): void;
  toggleMinimap(): void;
  toggleSidePanel(): void;
  destroy(): void;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A button that is not a form submit. */
function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** Adds label / value rows as a definition list. */
function rowsList(rows: readonly (readonly [string, string])[]): HTMLElement {
  const dl = el("dl", "detail-rows");
  for (const [k, v] of rows) {
    dl.append(el("dt", undefined, k), el("dd", undefined, v));
  }
  return dl;
}

export function mountPanels(host: HTMLElement, handlers: PanelHandlers): Panels {
  const layer = el("div", "ui-layer");
  const narrow = window.innerWidth < NARROW_PX;
  if (narrow) layer.classList.add("panel-closed", "places-closed");

  // ---- top bar: back, breadcrumb, room for later toolbar buttons -------------------------
  const topbar = el("header", "topbar");
  const crumbs = el("nav", "breadcrumb");
  crumbs.setAttribute("aria-label", "Where you are");
  const crumbList = el("ol");
  crumbs.append(crumbList);
  const toolbar = el("div", "toolbar");
  const panelToggle = button("tool-btn", "Details", () => toggleSidePanel());
  panelToggle.setAttribute("aria-controls", "side-panel");
  const contrast = mountContrastToggle("tool-btn", true);
  // A short "?" keeps the crowded top bar on one line; screen readers hear "Help (?)".
  const helpBtn = button("tool-btn", "?", handlers.onHelp);
  helpBtn.setAttribute("aria-label", "Help (?)");
  toolbar.append(panelToggle, helpBtn, contrast.button);
  topbar.append(button("back-btn", "← New repo", handlers.onBack), crumbs, toolbar);

  // ---- accessibility list ---------------------------------------------------------------
  const places = el("nav", "places");
  places.setAttribute("aria-label", "Places on this level");
  const placesToggle = button("places-toggle", "Places", () => {
    layer.classList.toggle("places-closed");
    placesToggle.setAttribute("aria-expanded", String(!layer.classList.contains("places-closed")));
  });
  placesToggle.setAttribute("aria-expanded", String(!narrow));
  const placesList = el("ul", "places-list");
  places.append(placesToggle, placesList);

  // ---- side panel: details on top, code below -------------------------------------------
  const side = el("aside", "side-panel");
  side.id = "side-panel";
  side.setAttribute("aria-label", "Details and code");
  const details = el("section", "details");
  details.setAttribute("aria-label", "Details");
  const code = el("section", "code-view");
  code.setAttribute("aria-label", "Code view");
  const codeTitle = el("h2", "code-title", "Code");
  // Shown under the title when a chest or trap points past the lines that are rendered.
  const codeNote = el("p", "code-note");
  codeNote.hidden = true;
  const codeBody = el("div", "code-body");
  codeBody.tabIndex = 0; // keyboard users can scroll the code with the arrow keys once it has focus
  codeBody.append(el("p", "panel-hint", "Enter a file and step on its lectern to read its code."));
  code.append(codeTitle, codeNote, codeBody);
  side.append(details, code);

  // ---- legend, minimap, status line, announcer -------------------------------------------
  const legend = el("section", "legend");
  legend.setAttribute("aria-label", "Legend");
  legend.hidden = narrow; // on small screens it would cover the map; L shows it
  const minimapWrap = el("div", "minimap");
  const minimapCanvas = el("canvas", "minimap-canvas");
  minimapCanvas.width = MINIMAP_SIZE;
  minimapCanvas.height = MINIMAP_SIZE;
  minimapCanvas.setAttribute("aria-hidden", "true"); // the places list is the accessible version
  minimapWrap.append(minimapCanvas);
  const status = el("div", "status-line");
  const announcer = el("div", "sr-only");
  announcer.setAttribute("role", "status");
  announcer.setAttribute("aria-live", "polite");

  layer.append(topbar, places, side, legend, minimapWrap, status, announcer);
  host.append(layer);

  // ---- behaviour -----------------------------------------------------------------------
  function toggleSidePanel(): void {
    layer.classList.toggle("panel-closed");
    panelToggle.setAttribute("aria-expanded", String(!layer.classList.contains("panel-closed")));
  }
  panelToggle.setAttribute("aria-expanded", String(!narrow));

  // The legend glyphs are painted with the map's colours, so they are redrawn when the theme changes.
  let legendEntries: readonly LegendEntry[] = [];
  const stopThemeWatch = onThemeChange(() => drawLegend());
  function drawLegend(): void {
    const theme = currentTheme();
    const list = el("ul", "legend-list");
    for (const e of legendEntries) {
      const li = el("li");
      const c = el("canvas", "legend-glyph");
      c.width = c.height = 24;
      c.setAttribute("aria-hidden", "true");
      const ctx = c.getContext("2d");
      if (ctx) {
        ctx.fillStyle = theme.floor; // the glyphs are drawn on a floor-colored swatch, as in the map
        ctx.fillRect(0, 0, 24, 24);
        GLYPHS[e.kind](ctx, theme, 0, 0, 24, e.tier);
      }
      li.append(c, el("span", undefined, e.label));
      list.append(li);
    }
    legend.replaceChildren(el("h2", "legend-title", "Legend"), list);
  }

  function announce(text: string): void {
    // Re-setting identical text would not be announced, so blank it first.
    announcer.textContent = "";
    announcer.textContent = text;
  }

  return {
    layer,
    minimapCanvas,
    toolbar,

    showDetails(target, features = []) {
      const d = describeTarget(target);
      const nodes: Node[] = [el("h2", "details-title", d.title)];
      if (d.rows.length > 0) nodes.push(rowsList(d.rows));
      if (d.note) nodes.push(el("p", "details-note", d.note));
      // Signal rows (counts for a room, explanations for a file); nothing renders when empty.
      if (features.length > 0) nodes.push(rowsList(features));
      details.replaceChildren(...nodes);
    },

    showCode(path, text, line) {
      codeTitle.textContent = path;
      const slice = sliceCode(text);
      const beyond = lineBeyondMessage(line, slice);
      codeNote.textContent = beyond ?? "";
      codeNote.hidden = beyond === null;
      if (beyond !== null) announce(beyond);
      const frag = document.createDocumentFragment();
      let target: HTMLElement | null = null;
      slice.lines.forEach((content, i) => {
        const row = el("div", "code-line");
        row.append(
          el("span", "ln", String(i + 1)),
          el("span", "lt", content === "" ? " " : content),
        );
        if (line === i + 1) {
          row.classList.add("hl");
          target = row;
        }
        frag.append(row);
      });
      if (slice.truncated)
        frag.append(
          el("p", "panel-hint", `Showing first ${CODE_LINE_LIMIT} of ${slice.total} lines`),
        );
      if (slice.lines.length === 0) frag.append(el("p", "panel-hint", "This file is empty."));
      codeBody.replaceChildren(frag);
      codeBody.scrollTop = 0;
      // Only scroll the code box itself (not the page): the row's offset inside it.
      const row = target as HTMLElement | null;
      if (row)
        codeBody.scrollTop = Math.max(
          0,
          row.offsetTop - codeBody.clientHeight / 2 + row.offsetHeight / 2,
        );
      if (line !== undefined && narrow) layer.classList.remove("panel-closed"); // a bottom sheet must show what was asked for
    },

    showCodeMessage(path, message) {
      codeTitle.textContent = path;
      codeNote.hidden = true;
      codeBody.replaceChildren(el("p", "panel-hint", message));
    },

    clearCode() {
      codeTitle.textContent = "Code";
      codeNote.hidden = true;
      codeBody.replaceChildren(
        el("p", "panel-hint", "Enter a file and step on its lectern to read its code."),
      );
    },

    setBreadcrumb(segments) {
      crumbList.replaceChildren(
        ...segments.map((seg, i) => {
          const li = el("li");
          const last = i === segments.length - 1;
          const b = button("crumb", seg.label, () => handlers.onJump(seg.depth));
          if (last) b.setAttribute("aria-current", "location");
          li.append(b);
          if (!last) li.append(el("span", "crumb-sep", "›"));
          return li;
        }),
      );
    },

    setLegend(entries) {
      legendEntries = entries;
      drawLegend();
    },

    setA11yList(items) {
      // If the keyboard focus is on a button of the old list, the rebuild would drop it on <body>
      // (the button is removed). Hand it to the first button of the new list instead.
      const hadFocus = placesList.contains(document.activeElement);
      placesList.replaceChildren(
        ...items.map((item) => {
          const li = el("li");
          li.append(button("place-btn", item.label, item.action));
          return li;
        }),
      );
      if (hadFocus) (placesList.querySelector<HTMLElement>(".place-btn") ?? placesToggle).focus();
    },

    say(text) {
      status.textContent = text;
      announce(text);
    },
    announce,

    toggleLegend() {
      legend.hidden = !legend.hidden;
    },
    toggleMinimap() {
      minimapWrap.hidden = !minimapWrap.hidden;
    },
    toggleSidePanel,
    destroy() {
      stopThemeWatch();
      contrast.dispose();
      layer.remove();
    },
  };
}
