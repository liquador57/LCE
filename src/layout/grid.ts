// The grid layout (spec-explorer.md section 7.2): a shelf-packed tidy tree. Every card sits in one cell
// of a regular grid; a folder's subtree occupies a rectangle of cells (its BLOCK). Pure, deterministic
// and iterative.
//
//   - A leaf's block is 1 x 1.
//   - A folder's card is at the top-left of its block. Its children's blocks, in name order, go on SHELVES
//     starting one column right and one row down; a shelf is at most T columns wide, where
//     T = max(widest child, ceil(sqrt(1.6 * total child area))), so blocks stay roughly 16:10.
//   - Column 0 of a block, below its card, stays empty: it is the TRUNK LANE for the folder's lines
//     (edges.ts), so lines never cross a card.

import { comparePaths } from "../core/paths";
import type { CardStats } from "../model/folderStats";
import type { CompactNode } from "./compact";
import type { Card, GridLayout } from "./types";

/** Bump whenever the same tree would give a different picture (it is in links and snapshots). */
export const LAYOUT_VERSION = 1;

/** Card and gap sizes in world units (CSS px at zoom 1). */
export const CELL = { cardW: 240, cardH: 136, gapX: 48, gapY: 40 } as const;
export const CELL_W = CELL.cardW + CELL.gapX;
export const CELL_H = CELL.cardH + CELL.gapY;

/** Shelf width for these child blocks. */
export function shelfWidth(blocks: readonly { w: number; h: number }[]): number {
  let widest = 0;
  let area = 0;
  for (const b of blocks) {
    widest = Math.max(widest, b.w);
    area += b.w * b.h;
  }
  return Math.max(widest, Math.ceil(Math.sqrt(1.6 * area)));
}

type Block = {
  node: CompactNode;
  w: number;
  h: number;
  /** Each child's offset inside this block. */
  offsets: { col: number; row: number }[];
  children: Block[];
};

/** Children in name order: the name of the first folder of each chain. */
function ordered(children: readonly CompactNode[]): CompactNode[] {
  const nameOf = (c: CompactNode): string => {
    const first = c.folders[0] as string;
    return first.slice(first.lastIndexOf("/") + 1);
  };
  return [...children].sort(
    (a, b) => comparePaths(nameOf(a), nameOf(b)) || comparePaths(a.id, b.id),
  );
}

export function layoutGrid(
  root: CompactNode,
  stats: (n: CompactNode, childCards: number) => CardStats,
): Omit<GridLayout, "edges"> {
  // ---- bottom-up: block sizes (post-order with an explicit stack) ------------------------------
  const blockOf = new Map<CompactNode, Block>();
  const order: CompactNode[] = [];
  const stack: CompactNode[] = [root];
  while (stack.length > 0) {
    const n = stack.pop() as CompactNode;
    order.push(n);
    for (const c of n.children) stack.push(c);
  }
  for (let i = order.length - 1; i >= 0; i--) {
    const n = order[i] as CompactNode;
    const kids = ordered(n.children).map((c) => blockOf.get(c) as Block);
    if (kids.length === 0) {
      blockOf.set(n, { node: n, w: 1, h: 1, offsets: [], children: [] });
      continue;
    }
    const T = shelfWidth(kids);
    const offsets: { col: number; row: number }[] = [];
    let x = 0;
    let shelfTop = 0;
    let shelfH = 0;
    let maxW = 0;
    for (const k of kids) {
      if (x > 0 && x + k.w > T) {
        shelfTop += shelfH;
        x = 0;
        shelfH = 0;
      }
      offsets.push({ col: 1 + x, row: 1 + shelfTop });
      x += k.w;
      shelfH = Math.max(shelfH, k.h);
      maxW = Math.max(maxW, x);
    }
    blockOf.set(n, { node: n, w: 1 + maxW, h: 1 + shelfTop + shelfH, offsets, children: kids });
  }

  // ---- top-down: absolute cells --------------------------------------------------------------
  const cards: Card[] = [];
  const top = blockOf.get(root) as Block;
  const place: { b: Block; col: number; row: number; parent: string | null }[] = [
    { b: top, col: 0, row: 0, parent: null },
  ];
  while (place.length > 0) {
    const { b, col, row, parent } = place.pop() as (typeof place)[number];
    const n = b.node;
    // Keys in a fixed order so JSON.stringify of the layout is byte-stable.
    cards.push({
      id: n.id,
      label: n.label,
      path: n.id,
      folders: n.folders,
      depth: n.depth,
      col,
      row,
      parent,
      collapsed: n.node.collapsed,
      stats: stats(n, n.children.length),
    });
    b.children.forEach((k, i) => {
      const o = b.offsets[i] as { col: number; row: number };
      place.push({ b: k, col: col + o.col, row: row + o.row, parent: n.id });
    });
  }
  cards.sort((a, b) => comparePaths(a.id, b.id));
  return { layoutVersion: LAYOUT_VERSION, cards, cols: top.w, rows: top.h };
}
