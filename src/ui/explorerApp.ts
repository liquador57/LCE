// The code explorer (spec-explorer.md sections 7 to 11): folder cards on a grid, drawn on one canvas, with
// panels around it. main.ts loads a repo and hands its layout to showCodeExplorer(), which owns the canvas,
// the panels and the input from then on.
//
// Every input source (mouse, keyboard, touch, and hands through ExplorerApi.dispatch) produces Commands;
// view/state.ts turns each into the next state plus effects, which are carried out here.

import { dirname } from "../core/paths";
import type { Command } from "../input/commands";
import { keyToCommand } from "../input/keyboard";
import { attachPointer } from "../input/pointer";
import { cardRect, indexCards } from "../layout/hit";
import type { Card, GridLayout } from "../layout/types";
import { drawList } from "../render/cardDraw";
import { CardRenderer } from "../render/cardRenderer";
import { CARD_THEMES } from "../render/palette";
import { fitRect, type Cam, type Insets, type View } from "../view/camera";
import { initialView, reduce, subtreeRect, type Effect, type ViewState } from "../view/state";
import type { WorkerClient } from "../worker/client";
import type { FolderFile } from "../worker/protocol";
import { legendRows, parseTypeQuery } from "./explorerText";
import { mountExplorerPanels } from "./explorerPanels";
import { openHelp, type HelpOverlay } from "./helpOverlay";
import { openSearch, type SearchOverlay } from "./searchOverlay";
import { NOTICE_HOST_CLASS } from "./share";
import { categorize } from "../model/fileType";
import { extOf } from "../core/paths";
import { isHighContrast, onThemeChange } from "./theme";

/** How long a camera jump (fit, focus) takes. */
const TWEEN_MS = 250;

export type ExplorerApi = {
  /** The top bar's button group. */
  toolbar: HTMLElement;
  /** The overlay element the panels live in. */
  layer: HTMLElement;
  /** Status line + screen-reader announcement. */
  say(text: string): void;
  /** Feeds a command, as the mouse and keyboard do (hand gestures use this). */
  dispatch(cmd: Command): void;
  /** The map canvas (hand taps on it become commands; elsewhere they become clicks). */
  canvas: HTMLCanvasElement;
  /** The card under the pointer or hand cursor, if any. */
  hovered(): string | null;
};

export type ExplorerOptions = {
  /** Called when the selection changes (main.ts keeps the link's focus in step). */
  onSelect?(id: string | null): void;
  /** Start with this folder selected and zoomed to. */
  focus?: string;
};

declare global {
  interface Window {
    /** Dev server only: lets e2e tests see what the canvas shows (it has no DOM to query). */
    __lceExplorer?: {
      /** A card's rectangle in viewport (client) pixels, as currently drawn. */
      cardRect(id: string): { x: number; y: number; w: number; h: number } | null;
      camera(): Cam;
      state(): Pick<ViewState, "selected" | "focused" | "sheet" | "file" | "filter" | "hovered">;
    };
  }
}

function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

export function showCodeExplorer(
  root: HTMLElement,
  client: WorkerClient,
  layout: GridLayout,
  repoName: string,
  onBack: () => void,
  opts: ExplorerOptions = {},
  onMounted?: (api: ExplorerApi) => void,
): () => void {
  const canvas = document.createElement("canvas");
  canvas.className = "map-canvas";
  canvas.setAttribute("role", "img");
  canvas.setAttribute(
    "aria-label",
    `Folders of ${repoName} as cards on a grid. Use the Folders list, the arrow keys or Search to move between them.`,
  );
  root.replaceChildren(canvas, ...root.querySelectorAll(`:scope > .${NOTICE_HOST_CLASS}`));

  const index = indexCards(layout.cards);
  const renderer = new CardRenderer(canvas);
  renderer.repoName = repoName;
  const themeNow = () => (isHighContrast() ? CARD_THEMES.highContrast : CARD_THEMES.default);
  renderer.setTheme(themeNow());
  let view: View = renderer.view;

  const rootCard = layout.cards.find((c) => c.parent === null);
  const fitAllCam = (): Cam => fitRect(subtreeRect(index, rootCard?.id ?? ""), view);
  let state: ViewState = initialView(fitAllCam());
  /** The camera on screen; it tweens toward state.camera after a jump. */
  let shown: Cam = state.camera;
  let tween: { from: Cam; t0: number } | null = null;
  let dirty = true;

  // Files of the open sheet (for the file view's rows).
  let sheetFiles = new Map<string, FolderFile>();
  let overlay: SearchOverlay | null = null;
  let help: HelpOverlay | null = null;

  const panels = mountExplorerPanels(root, repoName, legendRows(layout), {
    onBack,
    onCommand: (cmd) => dispatch(cmd),
  });
  panels.setTheme(themeNow());
  const stopTheme = onThemeChange(() => {
    renderer.setTheme(themeNow());
    panels.setTheme(themeNow());
    dirty = true;
  });
  const say = (text: string): void => panels.say(text);

  renderer.onResize = (v) => {
    const first = view.w <= 1 && view.h <= 1;
    view = v;
    if (first) {
      state = { ...state, camera: fitAllCam() };
      shown = state.camera;
    }
    dirty = true;
  };
  // The canvas was measured before the first frame; fit to the real size.
  view = renderer.view;
  state = { ...state, camera: fitAllCam() };
  shown = state.camera;

  function run(effects: readonly Effect[]): void {
    for (const e of effects) {
      switch (e.type) {
        case "announce":
          say(e.text);
          break;
        case "animateCamera":
          tween = { from: shown, t0: performance.now() };
          break;
        case "loadFolderFiles": {
          const card = index.byId.get(e.cardId);
          if (!card) break;
          client.folderFiles(e.cardId).then(
            (d) => {
              if (state.sheet !== e.cardId) return; // closed or moved on meanwhile
              sheetFiles = new Map(d.files.map((f) => [f.path, f]));
              panels.showSheet(card, d.files, state.filter);
              panels.update(state, index);
              const n = d.files.length;
              say(`${n.toLocaleString("en-US")} ${n === 1 ? "file" : "files"} in ${card.label}`);
            },
            (err: unknown) => say(`Could not list the files: ${String(err)}`),
          );
          break;
        }
        case "loadFile": {
          const f = sheetFiles.get(e.path);
          if (!f) break;
          panels.showFile(f, null);
          panels.update(state, index);
          client.fileDetails(e.path).then(
            (d) => {
              if (state.file === e.path) panels.showFile(f, d);
            },
            (err: unknown) => say(`Could not open the file: ${String(err)}`),
          );
          break;
        }
        case "openSearch":
          void openSearchOverlay();
          break;
        case "openHelp":
          if (!help)
            help = openHelp(root, () => {
              help = null;
            });
          break;
        case "toggleLegend":
          panels.toggleLegend();
          break;
      }
    }
  }

  function dispatch(cmd: Command): void {
    // A point on the screen must mean what is drawn there: a camera animation stops where it is.
    if (tween && (cmd.type === "activate" || cmd.type === "hover" || cmd.type === "zoomAt")) {
      tween = null;
      state = { ...state, camera: shown };
    }
    const before = state;
    const r = reduce(state, cmd, { index, view, insets: insets(cmd) });
    state = r.state;
    if (state.camera !== before.camera && !r.effects.some((e) => e.type === "animateCamera")) {
      tween = null;
      shown = state.camera;
    }
    run(r.effects);
    if (
      state.selected !== before.selected ||
      state.sheet !== before.sheet ||
      state.file !== before.file ||
      state.filter !== before.filter
    ) {
      panels.update(state, index);
      if (state.selected !== before.selected) opts.onSelect?.(state.selected);
    }
    if (state !== before) dirty = true;
  }

  /**
   * What the panels cover, so fitting and revealing keep cards in the open part of the map: the top
   * bar, the status line, and the details panel (right side, or a bottom sheet on narrow screens)
   * whenever a folder is, or is about to be, selected.
   */
  function insets(cmd: Command): Insets {
    const canvasBox = canvas.getBoundingClientRect();
    const top = Math.max(
      0,
      (panels.layer.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0) - canvasBox.top,
    );
    const statusH = panels.layer.querySelector(".status-line")?.getBoundingClientRect().height ?? 0;
    const selecting =
      state.selected !== null ||
      ["activate", "selectCard", "moveSelection", "focusSelected"].includes(cmd.type);
    const out: Insets = { top, right: 0, bottom: statusH, left: 0 };
    if (!selecting) return out;
    if (view.w < 720)
      out.bottom = Math.max(out.bottom, view.h * 0.45); // the bottom sheet
    else {
      const side = parseFloat(getComputedStyle(panels.layer).getPropertyValue("--side-w")) || 360;
      out.right = side;
    }
    return out;
  }

  /** The card that holds a folder path (a compacted card holds several). */
  const cardOfFolder = new Map<string, Card>();
  for (const c of layout.cards) for (const f of c.folders) cardOfFolder.set(f, c);

  async function openSearchOverlay(): Promise<void> {
    if (overlay) return;
    try {
      const paths = await client.paths();
      if (overlay) return;
      overlay = openSearch(
        root,
        paths,
        (path, isDir) => {
          const card = cardOfFolder.get(isDir ? path : dirname(path));
          if (!card) return say(`${path} is not shown on the map.`);
          dispatch({ type: "selectCard", id: card.id, focus: true });
          if (!isDir) {
            dispatch({ type: "activateSelected" });
            // The file view needs the sheet's file list: open it once the list has arrived.
            client.folderFiles(card.id).then(
              (d) => {
                sheetFiles = new Map(d.files.map((f) => [f.path, f]));
                dispatch({ type: "openFile", path });
              },
              () => {},
            );
          }
        },
        () => {
          overlay = null;
          dirty = true;
        },
        (raw) => {
          const { categories, rest } = parseTypeQuery(raw);
          return {
            query: rest,
            keep:
              categories.length === 0
                ? null
                : (p, isDir) => !isDir && categories.includes(categorize(p, extOf(p))),
          };
        },
      );
    } catch (err) {
      say(`Search is unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ---- input ------------------------------------------------------------------------------------------
  const detachPointer = attachPointer(canvas, dispatch);
  const onKey = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
    if (isTyping(e.target) || overlay || help) return;
    // A focused button keeps Enter and Space; the code view keeps the arrows for scrolling.
    if (e.target instanceof HTMLButtonElement && (e.key === "Enter" || e.key === " ")) return;
    if (
      e.key.startsWith("Arrow") &&
      e.target instanceof HTMLElement &&
      e.target.closest(".code-body")
    )
      return;
    const cmd = keyToCommand(e, view);
    if (!cmd) return;
    e.preventDefault();
    dispatch(cmd);
  };
  window.addEventListener("keydown", onKey);

  // ---- frames ---------------------------------------------------------------------------------------
  let raf = 0;
  const loop = (now: number): void => {
    if (tween) {
      const k = Math.min(1, (now - tween.t0) / TWEEN_MS);
      const e = 1 - (1 - k) ** 3; // ease out
      const a = tween.from;
      const b = state.camera;
      // Interpolate in log-zoom so a big zoom change feels even.
      const zoom = Math.exp(Math.log(a.zoom) + (Math.log(b.zoom) - Math.log(a.zoom)) * e);
      // Keep the screen centre on the straight path between the two centres.
      const ca = { x: a.x + view.w / 2 / a.zoom, y: a.y + view.h / 2 / a.zoom };
      const cb = { x: b.x + view.w / 2 / b.zoom, y: b.y + view.h / 2 / b.zoom };
      const cx = ca.x + (cb.x - ca.x) * e;
      const cy = ca.y + (cb.y - ca.y) * e;
      shown = { x: cx - view.w / 2 / zoom, y: cy - view.h / 2 / zoom, zoom };
      if (k >= 1) {
        shown = state.camera;
        tween = null;
      }
      dirty = true;
    }
    if (dirty) {
      dirty = false;
      renderer.draw(
        drawList(layout, index, shown, view, {
          selected: state.selected,
          hovered: state.hovered,
          filter: state.filter,
        }),
        shown,
      );
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  panels.update(state, index);
  say(
    `${repoName}: ${layout.cards.length.toLocaleString("en-US")} folders. Click a folder, or use the arrow keys.`,
  );
  if (opts.focus !== undefined && index.byId.has(opts.focus)) {
    dispatch({ type: "selectCard", id: opts.focus, focus: true });
    shown = state.camera;
    tween = null;
  }
  if (import.meta.env.DEV) {
    window.__lceExplorer = {
      cardRect: (id) => {
        const c = index.byId.get(id);
        if (!c) return null;
        const r = cardRect(c);
        const b = canvas.getBoundingClientRect();
        return {
          x: b.left + (r.x - shown.x) * shown.zoom,
          y: b.top + (r.y - shown.y) * shown.zoom,
          w: r.w * shown.zoom,
          h: r.h * shown.zoom,
        };
      },
      camera: () => shown,
      state: () => ({
        selected: state.selected,
        focused: state.focused,
        sheet: state.sheet,
        file: state.file,
        filter: state.filter,
        hovered: state.hovered,
      }),
    };
  }
  onMounted?.({
    toolbar: panels.toolbar,
    layer: panels.layer,
    say,
    dispatch,
    canvas,
    hovered: () => state.hovered,
  });

  return () => {
    cancelAnimationFrame(raf);
    overlay?.close();
    help?.close();
    stopTheme();
    window.removeEventListener("keydown", onKey);
    detachPointer();
    renderer.destroy();
    panels.destroy();
    if (import.meta.env.DEV) delete window.__lceExplorer;
  };
}
