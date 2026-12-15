// Checks every promise the grid layout and edge routing make (spec-explorer.md sections 7.2 and 8).
// Returns a list of problems (empty = fine), so a failing test says what broke.

import { CELL, CELL_H, CELL_W } from "../../src/layout/grid";
import type { Card, Edge, GridLayout } from "../../src/layout/types";

type Box = { c0: number; r0: number; c1: number; r1: number };

/** Each card's subtree extent in cells (its block, as far as cards show it). */
function subtreeBoxes(cards: readonly Card[]): Map<string, Box> {
  const kids = new Map<string, Card[]>();
  for (const c of cards)
    if (c.parent !== null) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
  const box = new Map<string, Box>();
  // Deepest first: sort by depth of the parent chain via repeated passes would be slow; use a post-order walk.
  const root = cards.find((c) => c.parent === null);
  if (!root) return box;
  const stack: { c: Card; done: boolean }[] = [{ c: root, done: false }];
  while (stack.length) {
    const top = stack.pop() as { c: Card; done: boolean };
    const ch = kids.get(top.c.id) ?? [];
    if (!top.done) {
      stack.push({ c: top.c, done: true });
      for (const k of ch) stack.push({ c: k, done: false });
      continue;
    }
    const b: Box = { c0: top.c.col, r0: top.c.row, c1: top.c.col, r1: top.c.row };
    for (const k of ch) {
      const kb = box.get(k.id) as Box;
      b.c0 = Math.min(b.c0, kb.c0);
      b.r0 = Math.min(b.r0, kb.r0);
      b.c1 = Math.max(b.c1, kb.c1);
      b.r1 = Math.max(b.r1, kb.r1);
    }
    box.set(top.c.id, b);
  }
  return box;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.c0 <= b.c1 && b.c0 <= a.c1 && a.r0 <= b.r1 && b.r0 <= a.r1;

export function layoutProblems(l: GridLayout): string[] {
  const out: string[] = [];
  const cells = new Map<string, string>();
  const byId = new Map(l.cards.map((c) => [c.id, c]));
  for (const c of l.cards) {
    const k = `${c.col},${c.row}`;
    if (cells.has(k)) out.push(`cell ${k} holds ${cells.get(k)} and ${c.id}`);
    cells.set(k, c.id);
    if (c.col < 0 || c.row < 0 || c.col >= l.cols || c.row >= l.rows)
      out.push(`${c.id} outside the grid`);
    if (c.parent !== null) {
      const p = byId.get(c.parent);
      if (!p) out.push(`${c.id}: missing parent ${c.parent}`);
      else if (!(c.col > p.col && c.row > p.row)) out.push(`${c.id} is not below-right of ${p.id}`);
    }
  }
  const boxes = subtreeBoxes(l.cards);
  const kids = new Map<string, Card[]>();
  for (const c of l.cards)
    if (c.parent !== null) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
  for (const [pid, ch] of kids) {
    for (let i = 0; i < ch.length; i++)
      for (let j = i + 1; j < ch.length; j++) {
        const a = ch[i] as Card;
        const b = ch[j] as Card;
        if (overlaps(boxes.get(a.id) as Box, boxes.get(b.id) as Box))
          out.push(`blocks of ${a.id} and ${b.id} overlap`);
      }
    // The trunk lane: the parent's column below it, down to its last child row, holds no card.
    const p = byId.get(pid) as Card;
    const last = Math.max(...ch.map((c) => c.row));
    for (let r = p.row + 1; r <= last; r++)
      if (cells.has(`${p.col},${r}`)) out.push(`trunk lane of ${pid} blocked at row ${r}`);
  }
  return out;
}

type Seg = { x0: number; y0: number; x1: number; y1: number; parent: string };

function segments(edges: readonly Edge[]): Seg[] {
  const out: Seg[] = [];
  for (const e of edges)
    for (let i = 1; i < e.points.length; i++) {
      const [ax, ay] = e.points[i - 1] as [number, number];
      const [bx, by] = e.points[i] as [number, number];
      if (ax === bx && ay === by) continue;
      out.push({
        x0: Math.min(ax, bx),
        y0: Math.min(ay, by),
        x1: Math.max(ax, bx),
        y1: Math.max(ay, by),
        parent: e.parent,
      });
    }
  return out;
}

export function edgeProblems(l: GridLayout): string[] {
  const out: string[] = [];
  const segs = segments(l.edges);
  for (const s of segs)
    if (s.x0 !== s.x1 && s.y0 !== s.y1) out.push(`diagonal segment under ${s.parent}`);
  // No segment may enter a card's interior.
  for (const c of l.cards) {
    const x0 = c.col * CELL_W;
    const y0 = c.row * CELL_H;
    const x1 = x0 + CELL.cardW;
    const y1 = y0 + CELL.cardH;
    for (const s of segs)
      if (s.x0 < x1 && s.x1 > x0 && s.y0 < y1 && s.y1 > y0)
        out.push(`a line of ${s.parent} crosses ${c.id}`);
  }
  // Lines of different parents never touch.
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i] as Seg;
      const b = segs[j] as Seg;
      if (a.parent === b.parent) continue;
      if (a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1)
        out.push(`lines of ${a.parent} and ${b.parent} touch`);
    }
  // One edge per child, ending at the top centre of its card.
  const ends = new Map<string, number>();
  for (const e of l.edges) {
    ends.set(e.child, (ends.get(e.child) ?? 0) + 1);
    const c = l.cards.find((k) => k.id === e.child);
    const [ex, ey] = e.points[e.points.length - 1] as [number, number];
    if (!c || ex !== c.col * CELL_W + CELL.cardW / 2 || ey !== c.row * CELL_H)
      out.push(`edge to ${e.child} ends off its top centre`);
  }
  for (const c of l.cards)
    if (c.parent !== null && ends.get(c.id) !== 1)
      out.push(`${c.id} has ${ends.get(c.id) ?? 0} edges`);
  return out;
}
