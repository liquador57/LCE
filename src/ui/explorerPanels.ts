// The explorer's panels around the card canvas (spec-explorer.md section 10): top bar with breadcrumb and
// toolbar, the folder list (the accessible mirror of the canvas), the details panel with the file sheet
// and the file view, the legend with the type filter, the filter row and the status line.
// DOM only; every decision comes from view/state.ts through explorerApp.ts. File names come from the
// repository and are untrusted: text goes in through textContent, never innerHTML.

import type { Command } from "../input/commands";
import type { CardIndex } from "../layout/hit";
import type { Card } from "../layout/types";
import type { FileCategory } from "../model/fileType";
import type { CardTheme } from "../render/palette";
import type { ViewState } from "../view/state";
import { describeCard } from "../view/state";
import type { FileDetailsData, FolderFile } from "../worker/protocol";
import {
  breadcrumb,
  cardTitle,
  fileNote,
  fileRows,
  filterText,
  folderRows,
  groupChips,
  type LegendRow,
} from "./explorerText";
import { CATEGORY_LABEL } from "../model/fileType";
import { formatSize, sliceCode } from "./panelsLogic";
import { mountContrastToggle } from "./theme";

/** The folder list shows at most this many entries (a huge folder would make a huge list). */
const MAX_PLACES = 200;

export type PanelHandlers = {
  /** "← New repo". */
  onBack(): void;
  /** Toolbar buttons, legend rows, the filter row: they all issue commands. */
  onCommand(cmd: Command): void;
};

export type ExplorerPanels = {
  layer: HTMLElement;
  toolbar: HTMLElement;
  say(text: string): void;
  /** Re-renders everything that depends on the view state. */
  update(s: ViewState, ix: CardIndex): void;
  showSheet(card: Card, files: readonly FolderFile[], filter: readonly FileCategory[]): void;
  showFile(file: FolderFile, d: FileDetailsData | null): void;
  toggleLegend(): void;
  setTheme(t: CardTheme): void;
  destroy(): void;
};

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

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

function rows(pairs: readonly [string, string][]): HTMLElement {
  const dl = el("dl", "detail-rows");
  for (const [k, v] of pairs) dl.append(el("dt", undefined, k), el("dd", undefined, v));
  return dl;
}

export function mountExplorerPanels(
  host: HTMLElement,
  repoName: string,
  legend: readonly LegendRow[],
  h: PanelHandlers,
): ExplorerPanels {
  const layer = el("div", "ui-layer explorer-layer");
  const narrow = window.innerWidth < 720;
  let theme: CardTheme | null = null;

  // ---- top bar -------------------------------------------------------------------------------
  const topbar = el("header", "topbar");
  const crumbs = el("nav", "breadcrumb");
  crumbs.setAttribute("aria-label", "Selected folder");
  const crumbList = el("ol");
  crumbs.append(crumbList);
  const toolbar = el("div", "toolbar");
  const searchBtn = button("tool-btn", "Search", () => h.onCommand({ type: "openSearch" }));
  searchBtn.title = "Search files and folders (/)";
  const fitBtn = button("tool-btn", "Show all", () => h.onCommand({ type: "fitAll" }));
  fitBtn.title = "Show the whole repository (0)";
  const legendBtn = button("tool-btn", "Types", () => h.onCommand({ type: "toggleLegend" }));
  legendBtn.title = "File-type legend and filter (L)";
  const helpBtn = button("tool-btn", "?", () => h.onCommand({ type: "openHelp" }));
  helpBtn.setAttribute("aria-label", "Help (?)");
  const contrast = mountContrastToggle("tool-btn", true);
  toolbar.append(searchBtn, fitBtn, legendBtn, helpBtn, contrast.button);
  topbar.append(button("back-btn", "← New repo", h.onBack), crumbs, toolbar);

  // ---- filter row (only while a type filter is on) ------------------------------------------
  const filterRow = el("div", "filter-row");
  filterRow.setAttribute("role", "status");
  filterRow.hidden = true;
  const filterLabel = el("span");
  filterRow.append(
    filterLabel,
    button("tool-btn", "Clear", () => h.onCommand({ type: "clearFilter" })),
  );

  // ---- folder list: the accessible mirror of the canvas ---------------------------------------
  const places = el("nav", "places");
  places.setAttribute("aria-label", "Folders");
  if (narrow) layer.classList.add("places-closed");
  const placesToggle = button("places-toggle", "Folders", () => {
    layer.classList.toggle("places-closed");
    placesToggle.setAttribute("aria-expanded", String(!layer.classList.contains("places-closed")));
  });
  placesToggle.setAttribute("aria-expanded", String(!narrow));
  const placesList = el("ul", "places-list");
  places.append(placesToggle, placesList);

  // ---- details panel: folder, then its file sheet or one file ---------------------------------
  const side = el("aside", "side-panel");
  side.setAttribute("aria-label", "Details");
  side.hidden = true;
  const details = el("section", "details");
  details.setAttribute("aria-label", "Folder details");
  const sheet = el("section", "file-sheet");
  sheet.setAttribute("aria-label", "Files");
  sheet.hidden = true;
  const fileView = el("section", "code-view");
  fileView.setAttribute("aria-label", "File");
  fileView.hidden = true;
  side.append(details, sheet, fileView);

  // ---- legend with the type filter ---------------------------------------------------------------
  const legendBox = el("section", "legend");
  legendBox.setAttribute("aria-label", "File types");
  // Shown at the start only where it does not cover the folder list (the Types button toggles it).
  legendBox.hidden = narrow || window.innerHeight < 860;
  const legendList = el("ul", "legend-list");
  const swatches: { el: HTMLElement; cat: FileCategory }[] = [];
  const legendButtons = new Map<FileCategory, HTMLButtonElement>();
  for (const row of legend) {
    const b = button("legend-row", "", () =>
      h.onCommand({ type: "toggleType", category: row.category }),
    );
    const sw = el("span", "type-pill", row.tag);
    swatches.push({ el: sw, cat: row.category });
    b.append(
      sw,
      el("span", "legend-label", row.label),
      el("span", "legend-count", row.count.toLocaleString("en-US")),
    );
    b.setAttribute("aria-pressed", "false");
    b.title = `Show only folders with ${row.label} files`;
    legendButtons.set(row.category, b);
    const li = el("li");
    li.append(b);
    legendList.append(li);
  }
  legendBox.append(el("h2", "legend-title", "File types"), legendList);

  // ---- status line ---------------------------------------------------------------------------------
  const status = el("div", "status-line");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  layer.append(topbar, filterRow, places, side, legendBox, status);
  host.append(layer);

  const paintSwatches = (): void => {
    if (!theme) return;
    for (const s of swatches) {
      s.el.style.background = theme.categories[s.cat];
      s.el.style.color = theme.ink;
    }
    sheet.querySelectorAll<HTMLElement>("[data-cat]").forEach((p) => {
      const cat = p.dataset.cat as FileCategory;
      p.style.background = theme?.categories[cat] ?? "";
      p.style.color = theme?.ink ?? "";
    });
  };

  // What is shown, so update() only rebuilds what changed.
  let shown: {
    selected: string | null;
    sheet: string | null;
    file: string | null;
    filter: string;
  } = {
    selected: "\u0000", // forces the first render
    sheet: null,
    file: null,
    filter: "",
  };
  let sheetFiles: readonly FolderFile[] = [];
  let sheetCard: Card | null = null;

  function renderPlaces(s: ViewState, ix: CardIndex): void {
    const sel = s.selected === null ? undefined : ix.byId.get(s.selected);
    const root = ix.cards.find((c) => c.parent === null);
    const items: { card: Card; prefix: string }[] = [];
    if (sel) {
      const parent = sel.parent === null ? undefined : ix.byId.get(sel.parent);
      if (parent) items.push({ card: parent, prefix: "Up: " });
      items.push({ card: sel, prefix: "Selected: " });
      for (const c of ix.cards) if (c.parent === sel.id) items.push({ card: c, prefix: "" });
    } else if (root) {
      items.push({ card: root, prefix: "" });
      for (const c of ix.cards) if (c.parent === root.id) items.push({ card: c, prefix: "" });
    }
    const capped = items.slice(0, MAX_PLACES);
    placesList.replaceChildren(
      ...capped.map(({ card, prefix }) => {
        const li = el("li");
        const text =
          prefix +
          (card.parent === null ? describeCard({ ...card, label: repoName }) : describeCard(card));
        const b = button("place-btn", text, () =>
          h.onCommand({ type: "selectCard", id: card.id, focus: false }),
        );
        b.dataset.card = card.id;
        if (card.id === s.selected) b.setAttribute("aria-current", "true");
        li.append(b);
        return li;
      }),
    );
    if (items.length > MAX_PLACES)
      placesList.append(
        el("li", "panel-hint", `and ${items.length - MAX_PLACES} more (use Search)`),
      );
  }

  function renderDetails(s: ViewState, ix: CardIndex): void {
    const c = s.selected === null ? undefined : ix.byId.get(s.selected);
    side.hidden = !c;
    if (!c) return;
    const title = el("h2", "details-title", cardTitle(c, repoName));
    const actions = el("div", "details-actions");
    if (!c.collapsed && c.stats.directFiles > 0)
      actions.append(
        button("tool-btn", "Show files", () => h.onCommand({ type: "activateSelected" })),
      );
    actions.append(
      button("tool-btn", "Zoom to folder", () => h.onCommand({ type: "focusSelected" })),
    );
    details.replaceChildren(title, rows(folderRows(c)), actions);
  }

  function renderSheet(filter: readonly FileCategory[]): void {
    if (!sheetCard) return;
    const visible =
      filter.length === 0 ? sheetFiles : sheetFiles.filter((f) => filter.includes(f.category));
    const heading = el("h2", "code-title", `Files in ${cardTitle(sheetCard, repoName)}`);
    const nodes: Node[] = [heading];
    if (sheetFiles.length === 0) {
      nodes.push(
        el(
          "p",
          "panel-hint",
          sheetCard.collapsed
            ? "This folder is collapsed: its contents are not listed."
            : "This folder has no files of its own.",
        ),
      );
    } else if (visible.length === 0) {
      nodes.push(el("p", "panel-hint", "No files of the selected types here."));
    }
    for (const g of groupChips(visible)) {
      if (g.category) nodes.push(el("h3", "chip-group", CATEGORY_LABEL[g.category]));
      const ul = el("ul", "chip-list");
      for (const f of g.files) {
        const name = f.path.slice(f.path.lastIndexOf("/") + 1);
        const b = button("file-chip", "", () => h.onCommand({ type: "openFile", path: f.path }));
        const pill = el("span", "type-pill", f.tag);
        pill.dataset.cat = f.category;
        b.append(pill, el("span", "chip-name", name), el("span", "chip-size", formatSize(f.size)));
        b.setAttribute(
          "aria-label",
          `${name}, ${CATEGORY_LABEL[f.category]}, ${formatSize(f.size)}`,
        );
        b.dataset.path = f.path;
        const li = el("li");
        li.append(b);
        ul.append(li);
      }
      nodes.push(ul);
    }
    sheet.replaceChildren(...nodes);
    paintSwatches();
  }

  return {
    layer,
    toolbar,
    say: (text) => {
      status.textContent = text;
    },
    update(s, ix) {
      const filterKey = s.filter.join(",");
      if (s.selected !== shown.selected) {
        const trail = breadcrumb(ix, s.selected, repoName);
        crumbList.replaceChildren(
          ...trail.map((b, i) => {
            const li = el("li");
            if (i > 0) li.append(el("span", "crumb-sep", "/"));
            const crumb = button("crumb", b.label, () =>
              h.onCommand({ type: "selectCard", id: b.id, focus: true }),
            );
            if (i === trail.length - 1) crumb.setAttribute("aria-current", "location");
            li.append(crumb);
            return li;
          }),
        );
        renderDetails(s, ix);
        renderPlaces(s, ix);
      }
      if (s.sheet !== shown.sheet && s.sheet === null) {
        sheet.hidden = true;
        sheetCard = null;
      }
      if (s.file !== shown.file && s.file === null) fileView.hidden = true;
      if (filterKey !== shown.filter) {
        filterRow.hidden = s.filter.length === 0;
        filterLabel.textContent = s.filter.length === 0 ? "" : filterText(s.filter);
        for (const [cat, b] of legendButtons)
          b.setAttribute("aria-pressed", String(s.filter.includes(cat)));
        renderSheet(s.filter);
      }
      // While a file is open its view takes the room of the sheet.
      sheet.hidden = sheetCard === null || s.file !== null;
      shown = { selected: s.selected, sheet: s.sheet, file: s.file, filter: filterKey };
    },
    showSheet(card, files, filter) {
      sheetCard = card;
      sheetFiles = files;
      renderSheet(filter);
      sheet.hidden = false;
    },
    showFile(f, d) {
      const nodes: Node[] = [el("h2", "details-title", f.path), rows(fileRows(f, d))];
      if (!d) nodes.push(el("p", "panel-hint", "Reading…"));
      else {
        const note = fileNote(d);
        if (note) nodes.push(el("p", "panel-hint", note));
        if (d.symbols.length > 0) {
          const outline = el("ul", "outline-list");
          for (const sym of d.symbols.slice(0, 200)) {
            const li = el("li");
            li.append(
              button("place-btn", `${sym.name} (line ${sym.line})`, () => {
                fileView
                  .querySelector(`[data-line="${sym.line}"]`)
                  ?.scrollIntoView({ block: "center" });
              }),
            );
            outline.append(li);
          }
          nodes.push(el("h3", "chip-group", "Outline"), outline);
        }
        if (!note) {
          const slice = sliceCode(d.text);
          const body = el("div", "code-body");
          body.tabIndex = 0;
          slice.lines.forEach((line, i) => {
            const row = el("div", "code-line");
            row.dataset.line = String(i + 1);
            row.append(el("span", "ln", String(i + 1)), el("span", "lt", line));
            body.append(row);
          });
          if (slice.truncated)
            body.append(
              el(
                "p",
                "panel-hint",
                `Showing the first ${slice.lines.length.toLocaleString("en-US")} of ${slice.total.toLocaleString("en-US")} lines.`,
              ),
            );
          nodes.push(body);
        }
      }
      fileView.replaceChildren(...nodes);
      fileView.hidden = false;
      sheet.hidden = true;
    },
    toggleLegend() {
      legendBox.hidden = !legendBox.hidden;
    },
    setTheme(t) {
      theme = t;
      paintSwatches();
    },
    destroy() {
      contrast.dispose();
      layer.remove();
    },
  };
}
