// Finding cards: under a point (with target assistance for the hand cursor), inside the view, and the
// nearest one in a direction (arrow keys). Pure. World units are CSS px at zoom 1.

import { comparePaths } from "../core/paths";
import { CELL, CELL_H, CELL_W } from "./grid";
import type { Card } from "./types";

export type CardIndex = {
  cards: readonly Card[];
  /** "col,row" -> card. */
  cells: Map<string, Card>;
  byId: Map<string, Card>;
};

export function indexCards(cards: readonly Card[]): CardIndex {
  return {
    cards,
    cells: new Map(cards.map((c) => [`${c.col},${c.row}`, c])),
    byId: new Map(cards.map((c) => [c.id, c])),
  };
}

/** The card's rectangle in world units. */
export function cardRect(c: Card): { x: number; y: number; w: number; h: number } {
  return { x: c.col * CELL_W, y: c.row * CELL_H, w: CELL.cardW, h: CELL.cardH };
}

/** Distance from a point to a card's rectangle (0 inside). */
function distanceTo(c: Card, wx: number, wy: number): number {
  const r = cardRect(c);
  const dx = Math.max(r.x - wx, 0, wx - (r.x + r.w));
  const dy = Math.max(r.y - wy, 0, wy - (r.y + r.h));
  return Math.hypot(dx, dy);
}

/**
 * The card under world point (wx, wy), or else the nearest one within `slopWorld` (target assistance:
 * a hand cursor just outside a card still hits it). Ties go to the lower id.
 */
export function cardAt(ix: CardIndex, wx: number, wy: number, slopWorld: number): Card | null {
  const col = Math.floor(wx / CELL_W);
  const row = Math.floor(wy / CELL_H);
  let best: Card | null = null;
  let bestD = Infinity;
  for (let dc = -1; dc <= 1; dc++)
    for (let dr = -1; dr <= 1; dr++) {
      const c = ix.cells.get(`${col + dc},${row + dr}`);
      if (!c) continue;
      const d = distanceTo(c, wx, wy);
      if (d < bestD || (d === bestD && best && comparePaths(c.id, best.id) < 0)) {
        best = c;
        bestD = d;
      }
    }
  return best && bestD <= slopWorld ? best : null;
}

/**
 * Cards whose rectangles intersect `rect` (world units). Walks the grid cells in the rectangle, or every
 * card when that would be cheaper (zoomed far out). `visited`, if given, counts the cells or cards looked at.
 */
export function visibleCards(
  ix: CardIndex,
  rect: { x: number; y: number; w: number; h: number },
  visited?: { n: number },
): Card[] {
  const c0 = Math.floor(rect.x / CELL_W);
  const r0 = Math.floor(rect.y / CELL_H);
  const c1 = Math.floor((rect.x + rect.w) / CELL_W);
  const r1 = Math.floor((rect.y + rect.h) / CELL_H);
  const hits = (c: Card): boolean => {
    const r = cardRect(c);
    return (
      r.x < rect.x + rect.w && r.x + r.w > rect.x && r.y < rect.y + rect.h && r.y + r.h > rect.y
    );
  };
  const cellCount = (c1 - c0 + 1) * (r1 - r0 + 1);
  if (cellCount > ix.cards.length) {
    if (visited) visited.n += ix.cards.length;
    return ix.cards.filter(hits);
  }
  const out: Card[] = [];
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++) {
      if (visited) visited.n++;
      const card = ix.cells.get(`${c},${r}`);
      if (card && hits(card)) out.push(card);
    }
  return out;
}

export type Direction = "up" | "down" | "left" | "right";

/**
 * The nearest card in a direction from `from`, for the arrow keys: candidates must lie strictly that way;
 * the score prefers staying in line (sideways distance counts double). Ties go to the lower id.
 */
export function neighbour(ix: CardIndex, from: Card, dir: Direction): Card | null {
  let best: Card | null = null;
  let bestScore = Infinity;
  for (const c of ix.cards) {
    const dc = c.col - from.col;
    const dr = c.row - from.row;
    const along = dir === "right" ? dc : dir === "left" ? -dc : dir === "down" ? dr : -dr;
    const across = dir === "left" || dir === "right" ? Math.abs(dr) : Math.abs(dc);
    if (along <= 0) continue;
    const score = along + 2 * across;
    if (score < bestScore || (score === bestScore && best && comparePaths(c.id, best.id) < 0)) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
