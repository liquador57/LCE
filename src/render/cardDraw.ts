// What to draw this frame (spec-explorer.md sections 8, 10.1 and 12). Pure: the renderer only paints
// the list. Only cards in view are visited (layout/hit.ts visibleCards); edges are kept when their
// bounding box meets the view.

import { CELL } from "../layout/grid";
import { visibleCards, type CardIndex } from "../layout/hit";
import type { Card, Edge, GridLayout } from "../layout/types";
import type { FileCategory } from "../model/fileType";
import { viewRect, type Cam, type View } from "../view/camera";
import { dimmedByFilter } from "../view/state";

/** 0 = everything, 1 = name and bar, 2 = a block in the main type's colour, 3 = a dot (no edges). */
export type Lod = 0 | 1 | 2 | 3;

export function lodFor(cardScreenH: number): Lod {
  if (cardScreenH >= 110) return 0;
  if (cardScreenH >= 48) return 1;
  if (cardScreenH >= 16) return 2;
  return 3;
}

export type DrawItem =
  | { kind: "edge"; edge: Edge; accent: boolean }
  | { kind: "card"; card: Card; lod: Lod; dim: boolean; selected: boolean; hovered: boolean };

export type DrawState = {
  selected: string | null;
  hovered: string | null;
  filter: readonly FileCategory[];
};

/** Edges first (plain, then highlighted), then cards, so lines never cover a card. */
export function drawList(
  layout: GridLayout,
  ix: CardIndex,
  cam: Cam,
  view: View,
  s: DrawState,
): DrawItem[] {
  const lod = lodFor(CELL.cardH * cam.zoom);
  const r = viewRect(cam, view);
  const items: DrawItem[] = [];
  if (lod < 3) {
    const plain: DrawItem[] = [];
    const accent: DrawItem[] = [];
    const lit = (id: string): boolean => id === s.selected || id === s.hovered;
    for (const e of layout.edges) {
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const [x, y] of e.points) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      if (x1 < r.x || x0 > r.x + r.w || y1 < r.y || y0 > r.y + r.h) continue;
      const hot = lit(e.parent) || lit(e.child);
      (hot ? accent : plain).push({ kind: "edge", edge: e, accent: hot });
    }
    items.push(...plain, ...accent);
  }
  for (const card of visibleCards(ix, r)) {
    items.push({
      kind: "card",
      card,
      lod,
      dim: dimmedByFilter(card, s.filter),
      selected: card.id === s.selected,
      hovered: card.id === s.hovered,
    });
  }
  return items;
}
