// The explorer's state and the one reducer every input source goes through (spec-explorer.md sections
// 10.2 and 11). Pure: a command in, the next state and effects (things the controller must do) out.
//
// "Back" unwinds one step of: file details -> file sheet -> focus -> selection.

import type { Command } from "../input/commands";
import { CELL } from "../layout/grid";
import { cardAt, cardRect, neighbour, type CardIndex } from "../layout/hit";
import type { Card } from "../layout/types";
import { CATEGORY_ORDER, type FileCategory } from "../model/fileType";
import {
  fitRect,
  panBy,
  reveal,
  screenToWorld,
  zoomAt,
  type Cam,
  type Insets,
  type Rect,
  type View,
} from "./camera";

export type ViewState = {
  selected: string | null;
  /** The card whose subtree the camera was fitted to. */
  focused: string | null;
  /** The card whose file sheet is open. */
  sheet: string | null;
  /** The file whose details are open. */
  file: string | null;
  /** Active type filter, in CATEGORY_ORDER; empty = no filter. */
  filter: readonly FileCategory[];
  hovered: string | null;
  camera: Cam;
};

export type Effect =
  | { type: "loadFolderFiles"; cardId: string }
  | { type: "loadFile"; path: string }
  /** The camera jumped (fit, focus): the controller may tween to it instead of snapping. */
  | { type: "animateCamera" }
  | { type: "announce"; text: string }
  | { type: "openSearch" }
  | { type: "openHelp" }
  | { type: "toggleLegend" };

/** `insets`: screen px the panels cover (top bar, details panel); fits keep cards out from under them. */
export type ViewCtx = { index: CardIndex; view: View; insets?: Insets };

/** Zooming to a folder never goes past natural size: a single card should not fill the screen. */
const FOCUS_MAX_ZOOM = 1;

/** A card shorter than this on screen is zoomed to instead of opened (spec section 4.5). */
export const MIN_TARGET_PX = 48;
/** Target assistance around cards, in screen px. */
export const SLOP_PX = 24;

export function initialView(camera: Cam): ViewState {
  return {
    selected: null,
    focused: null,
    sheet: null,
    file: null,
    filter: [],
    hovered: null,
    camera,
  };
}

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** What is said when a card is selected. */
export function describeCard(c: Card): string {
  const name = c.parent === null ? `${c.label} (repository root)` : c.path;
  if (c.collapsed) return `${name}, collapsed, ${plural(c.stats.totalFiles, "file")}`;
  return `${name}, ${plural(c.stats.directFiles, "file")}, ${plural(c.stats.subfolders, "folder")}`;
}

/** The rectangle of a card and everything below it (its subtree), in world units. */
export function subtreeRect(ix: CardIndex, id: string): Rect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const c of ix.cards) {
    if (!(c.id === id || id === "" || c.id.startsWith(`${id}/`))) continue;
    const r = cardRect(c);
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return x0 === Infinity ? { x: 0, y: 0, w: 0, h: 0 } : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function select(s: ViewState, c: Card, ctx: ViewCtx, effects: Effect[]): ViewState {
  if (s.selected === c.id) return s;
  effects.push({ type: "announce", text: describeCard(c) });
  // A sheet for another folder closes when the selection moves on.
  const sheet = s.sheet === c.id ? s.sheet : null;
  return {
    ...s,
    selected: c.id,
    sheet,
    file: sheet ? s.file : null,
    camera: reveal(s.camera, cardRect(c), ctx.view, 24, ctx.insets), // keep the selection on screen
  };
}

function focus(s: ViewState, c: Card, ctx: ViewCtx, effects: Effect[]): ViewState {
  effects.push({ type: "animateCamera" });
  return {
    ...s,
    focused: c.id,
    camera: fitRect(subtreeRect(ctx.index, c.id), ctx.view, 40, ctx.insets, FOCUS_MAX_ZOOM),
  };
}

function openSheet(s: ViewState, c: Card, effects: Effect[]): ViewState {
  if (s.sheet === c.id) return s;
  effects.push({ type: "loadFolderFiles", cardId: c.id });
  return { ...s, sheet: c.id, file: null };
}

export function reduce(
  s: ViewState,
  cmd: Command,
  ctx: ViewCtx,
): { state: ViewState; effects: Effect[] } {
  const effects: Effect[] = [];
  const at = (x: number, y: number): Card | null => {
    const w = screenToWorld(s.camera, x, y);
    return cardAt(ctx.index, w.x, w.y, SLOP_PX / s.camera.zoom);
  };
  const done = (state: ViewState) => ({ state, effects });

  switch (cmd.type) {
    case "hover":
      return done({ ...s, hovered: at(cmd.x, cmd.y)?.id ?? null });
    case "unhover":
      return done({ ...s, hovered: null });

    case "activate": {
      const c = at(cmd.x, cmd.y);
      if (!c) return done(s);
      if (CELL.cardH * s.camera.zoom < MIN_TARGET_PX) {
        // Too small to aim at: bring it close first.
        return done(focus(select(s, c, ctx, effects), c, ctx, effects));
      }
      if (s.selected !== c.id) return done(select(s, c, ctx, effects));
      return done(openSheet(s, c, effects));
    }

    case "activateSelected": {
      const c = s.selected === null ? null : ctx.index.byId.get(s.selected);
      return done(c ? openSheet(s, c, effects) : s);
    }

    case "panBy":
      return done({ ...s, camera: panBy(s.camera, cmd.dx, cmd.dy) });
    case "zoomAt":
      return done({ ...s, camera: zoomAt(s.camera, cmd.x, cmd.y, cmd.factor) });

    case "fitAll": {
      const root = ctx.index.cards.find((c) => c.parent === null);
      effects.push({ type: "animateCamera" });
      return done({
        ...s,
        focused: null,
        camera: fitRect(subtreeRect(ctx.index, root?.id ?? ""), ctx.view, 40, ctx.insets),
      });
    }

    case "focusSelected": {
      const c = s.selected === null ? null : ctx.index.byId.get(s.selected);
      return done(c ? focus(s, c, ctx, effects) : s);
    }

    case "moveSelection": {
      const from = s.selected === null ? null : ctx.index.byId.get(s.selected);
      const next = from
        ? neighbour(ctx.index, from, cmd.dir)
        : (ctx.index.cards.find((c) => c.parent === null) ?? null);
      return done(next ? select(s, next, ctx, effects) : s);
    }

    case "selectCard": {
      const c = ctx.index.byId.get(cmd.id);
      if (!c) return done(s);
      const sel = select(s, c, ctx, effects);
      return done(cmd.focus ? focus(sel, c, ctx, effects) : sel);
    }

    case "openFile":
      if (s.file === cmd.path) return done(s);
      effects.push({ type: "loadFile", path: cmd.path });
      return done({ ...s, file: cmd.path });

    case "back":
      if (s.file !== null) return done({ ...s, file: null });
      if (s.sheet !== null) return done({ ...s, sheet: null });
      if (s.focused !== null) return done({ ...s, focused: null });
      if (s.selected !== null) {
        effects.push({ type: "announce", text: "Nothing selected" });
        return done({ ...s, selected: null });
      }
      return done(s);

    case "toggleType": {
      const on = new Set(s.filter);
      if (on.has(cmd.category)) on.delete(cmd.category);
      else on.add(cmd.category);
      return done({ ...s, filter: CATEGORY_ORDER.filter((c) => on.has(c)) });
    }
    case "clearFilter":
      return done(s.filter.length === 0 ? s : { ...s, filter: [] });

    case "openSearch":
    case "openHelp":
    case "toggleLegend":
      effects.push({ type: cmd.type });
      return done(s);
  }
}

/** True when a card has none of the filtered categories among its own files (it is drawn dimmed). */
export function dimmedByFilter(c: Card, filter: readonly FileCategory[]): boolean {
  if (filter.length === 0) return false;
  return !c.stats.byCategory.some(([cat]) => filter.includes(cat));
}
