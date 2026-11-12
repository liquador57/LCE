// Lazily generated interiors (spec 5.3): level 2 is a room (a hall with one side chamber
// per file), level 3 is a single file chamber (chests = functions, traps = TODOs, a lectern).
//
// Interiors use their OWN local tile coordinates: (0,0) is the top-left of the interior.
// Every rect includes its 1-tile wall ring, like overview rooms (floor = rect shrunk by 1).
// Deterministic: randomness only comes from deriveRng(seed, label). No recursion.

import { deriveRng } from "../core/rng";
import { comparePaths } from "../core/paths";
import type { FileNode, Layout, Rect, Room } from "../core/types";
import type { FileScan, TodoTag } from "../scanner/contentScan";
import type { OutlineSymbol, SymbolKind } from "../outline/outline";

/** At most this many files get their own chamber; the rest go on the shelf. */
export const MAX_CHAMBERS = 48;

const clamp = (lo: number, hi: number, v: number): number => Math.max(lo, Math.min(hi, v));

export type RoomInterior = {
  roomId: string;
  size: { w: number; h: number };
  hall: Rect;
  /** `door` is the chamber's own wall cell facing the hall; one walkable cell lies between it and the hall wall. */
  chambers: { path: string; rect: Rect; door: { x: number; y: number } }[];
  /** Paths of files that did not get a chamber, in comparePaths order. */
  shelf: string[];
  /** Cells on the hall's wall ring. `up` goes to the parent (or overview), otherwise to a child room. */
  exits: { roomId: string; x: number; y: number; up: boolean }[];
};

/**
 * Layout (local coordinates; '#' = wall ring, numbers = chambers in size order):
 *
 *      1###   3#####              chambers 1, 3, 5... sit above the hall,
 *      1 . #  3 . . #             chambers 2, 4, 6... below it, each row packed
 *      1###   3#####              left to right with 1 empty tile between chambers
 *        |      |                 (door on the chamber wall facing the hall;
 *   ###########################    one vestibule cell, then the hall wall opening)
 *   #                         #
 *  <  hall (up exit on left)   >  child-room exits on the right wall, 2 apart
 *   #                         #
 *   ###########################
 *        |
 *      2###
 *
 * A row is skipped entirely when empty, so a room with one file has a chamber only on top.
 *
 * Layouts (spec-layouts.md section 6): "procedural" orders chambers by size and lets the
 * seed pick which row gets chamber #1; the direct layouts ("down", "right") order chambers
 * by path and always start on top, so the same folder always looks the same.
 */
export function generateRoomInterior(
  room: Room,
  files: readonly FileNode[],
  childRoomIds: readonly string[],
  seed: string,
  layout: Layout = "procedural",
): RoomInterior {
  const direct = layout !== "procedural";
  const rng = deriveRng(seed, "interior:" + room.id);

  // Largest files first (ties by path) get chambers; copy so the caller's array is untouched.
  const bySize = files
    .filter((f) => f.type !== "dir")
    .sort((a, b) => b.size - a.size || comparePaths(a.path, b.path));
  const chosen = bySize.slice(0, MAX_CHAMBERS);
  if (direct) chosen.sort((a, b) => comparePaths(a.path, b.path));
  const shelf = bySize
    .slice(MAX_CHAMBERS)
    .map((f) => f.path)
    .sort(comparePaths);

  // Seeded choice of which side gets chamber #1, so different rooms are not all lopsided alike.
  const firstOnTop = direct || rng.next() < 0.5;

  // Pass 1: pack each row left to right and note the tallest chamber in each row.
  const sides = chosen.map((f) => clamp(3, 7, 3 + Math.floor(Math.log2(1 + f.size / 1024))));
  const rowX = [1, 1]; // next free x for [top, bottom] rows; x=0 stays clear for the hall's left wall
  const rowH = [0, 0];
  const placed = chosen.map((f, i) => {
    const row = (i % 2 === 0) === firstOnTop ? 0 : 1;
    const side = sides[i] as number;
    const x = rowX[row] as number;
    rowX[row] = x + side + 1;
    rowH[row] = Math.max(rowH[row] as number, side);
    return { f, row, side, x };
  });

  const widestRow = Math.max((rowX[0] as number) - 2, (rowX[1] as number) - 2, 0); // last chamber ends at rowX-2
  const hallW = Math.max(9, widestRow + 2);
  const kids = [...childRoomIds].sort(comparePaths);
  // Exits sit on odd offsets 1,3,5.. from the hall top; the hall must be tall enough for the last one.
  const hallH = Math.max(7, 2 * kids.length + 2);

  // Pass 2: vertical positions. A row's chambers bottom/top-align to the hall with a 1-tile gap.
  const topH = rowH[0] as number;
  const botH = rowH[1] as number;
  const hallY = topH > 0 ? topH + 1 : 0;
  const hall: Rect = { x: 0, y: hallY, w: hallW, h: hallH };
  const botY = hallY + hallH + 1;

  const chambers: RoomInterior["chambers"] = placed.map(({ f, row, side, x }) => {
    const y = row === 0 ? topH - side : botY;
    const rect: Rect = { x, y, w: side, h: side };
    const door =
      row === 0
        ? { x: x + Math.floor(side / 2), y: y + side - 1 } // bottom wall, faces the hall below
        : { x: x + Math.floor(side / 2), y }; // top wall, faces the hall above
    return { path: f.path, rect, door };
  });

  const exits: RoomInterior["exits"] = [
    { roomId: room.parent ?? "", x: hall.x, y: hall.y + Math.floor(hallH / 2), up: true },
    ...kids.map((roomId, i) => ({
      roomId,
      x: hall.x + hallW - 1,
      y: hall.y + 1 + 2 * i,
      up: false,
    })),
  ];

  const w = hallW;
  const h = botH > 0 ? botY + botH : hallY + hallH;
  return { roomId: room.id, size: { w, h }, hall, chambers, shelf, exits };
}

export type FileChamber = {
  path: string;
  size: { w: number; h: number };
  chests: { name: string; kind: SymbolKind; line: number; x: number; y: number }[];
  traps: { line: number; tag: TodoTag; x: number; y: number }[];
  lectern: { x: number; y: number };
  door: { x: number; y: number };
};

/**
 * A square chamber whose floor grows with the file's line count. Floor cells are
 * x,y in 1..f (the wall ring is row/column 0 and f+1).
 *  - door: bottom wall middle; lectern: the floor cell right above it.
 *  - chests: symbols in line order on the outermost floor ring, clockwise from the
 *    top-left, then inner rings. Symbols beyond the available cells are dropped.
 *  - traps: TODOs in line order on randomly shuffled remaining cells; extras beyond
 *    the free cells are dropped (the earliest lines are kept).
 * Direct layouts ("down", "right") use a tidy reading order instead, with no randomness:
 * the middle floor row first, then every second row below it, then every second row above
 * it, then the rows in between; each row left to right. Chests take that order in line
 * order, and traps continue it in line order after the last chest.
 */
export function generateFileChamber(
  path: string,
  lines: number,
  symbols: readonly OutlineSymbol[],
  todos: FileScan["todos"],
  seed: string,
  layout: Layout = "procedural",
): FileChamber {
  const rng = deriveRng(seed, "chamber:" + path);
  const f = clamp(5, 21, 5 + Math.floor(Math.sqrt(lines / 10)));
  const side = f + 2;
  const door = { x: Math.floor(side / 2), y: side - 1 };
  const lectern = { x: door.x, y: door.y - 1 };

  // Walk the floor ring by ring, each ring clockwise from its top-left corner.
  const walk: { x: number; y: number }[] = [];
  for (let k = 0; 1 + k <= f - k; k++) {
    const lo = 1 + k;
    const hi = f - k;
    for (let x = lo; x <= hi; x++) walk.push({ x, y: lo }); // top, left to right
    for (let y = lo + 1; y <= hi; y++) walk.push({ x: hi, y }); // right, downward
    if (hi > lo) {
      for (let x = hi - 1; x >= lo; x--) walk.push({ x, y: hi }); // bottom, right to left
      for (let y = hi - 1; y > lo; y--) walk.push({ x: lo, y }); // left, upward
    }
  }
  const notLectern = (c: { x: number; y: number }): boolean =>
    !(c.x === lectern.x && c.y === lectern.y);
  const free = walk.filter(notLectern);
  if (layout !== "procedural") {
    const mid = (f + 1) >> 1;
    const rows: number[] = [];
    for (let y = mid; y <= f; y += 2) rows.push(y);
    for (let y = mid - 2; y >= 1; y -= 2) rows.push(y);
    for (let y = 1; y <= f; y++) if (!rows.includes(y)) rows.push(y);
    const order = rows.flatMap((y) => Array.from({ length: f }, (_, i) => ({ x: i + 1, y })));
    const cells = order.filter(notLectern);
    const sorted = [...symbols].sort((a, b) => a.line - b.line);
    const chests = sorted.slice(0, cells.length).map((s, i) => {
      const c = cells[i] as { x: number; y: number };
      return { name: s.name, kind: s.kind, line: s.line, x: c.x, y: c.y };
    });
    const rest = cells.slice(chests.length);
    const traps = [...todos]
      .sort((a, b) => a.line - b.line)
      .slice(0, rest.length)
      .map((t, i) => {
        const c = rest[i] as { x: number; y: number };
        return { line: t.line, tag: t.tag, x: c.x, y: c.y };
      });
    return { path, size: { w: side, h: side }, chests, traps, lectern, door };
  }

  const sortedSyms = [...symbols].sort((a, b) => a.line - b.line); // stable: equal lines keep input order
  const chests = sortedSyms.slice(0, free.length).map((s, i) => ({
    name: s.name,
    kind: s.kind,
    line: s.line,
    x: (free[i] as { x: number }).x,
    y: (free[i] as { y: number }).y,
  }));

  // Traps use whatever the chests left, shuffled so they scatter instead of hugging the walls.
  const rest = rng.shuffle(free.slice(chests.length));
  const traps = [...todos]
    .sort((a, b) => a.line - b.line)
    .slice(0, rest.length)
    .map((t, i) => ({
      line: t.line,
      tag: t.tag,
      x: (rest[i] as { x: number }).x,
      y: (rest[i] as { y: number }).y,
    }));

  return { path, size: { w: side, h: side }, chests, traps, lectern, door };
}
