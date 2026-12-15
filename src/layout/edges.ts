// Lines between folder cards (spec-explorer.md section 8), straight from the parent/child structure and
// routed orthogonally in the gutters:
//
//   trunk  from the parent card's bottom centre straight down its block's empty column 0
//   bus    along the gutter just above each shelf of children
//   drop   from the bus down into the top centre of each child
//
// A child's card is the top-left cell of its block, so the children on one shelf share its top row.
// Pure.

import { CELL, CELL_H, CELL_W } from "./grid";
import type { Card, Edge } from "./types";

/** Centre x of a column, top y of a row, and the gutter line just above a row. */
const centreX = (col: number): number => col * CELL_W + CELL.cardW / 2;
const topY = (row: number): number => row * CELL_H;
const gutterAbove = (row: number): number => row * CELL_H - CELL.gapY / 2;

export function routeEdges(cards: readonly Card[]): Edge[] {
  const byId = new Map(cards.map((c) => [c.id, c]));
  const edges: Edge[] = [];
  for (const child of cards) {
    if (child.parent === null) continue;
    const p = byId.get(child.parent);
    if (!p) continue;
    const x0 = centreX(p.col);
    const bus = gutterAbove(child.row);
    const x1 = centreX(child.col);
    edges.push({
      parent: p.id,
      child: child.id,
      points: [
        [x0, topY(p.row) + CELL.cardH],
        [x0, bus],
        [x1, bus],
        [x1, topY(child.row)],
      ],
    });
  }
  return edges;
}
