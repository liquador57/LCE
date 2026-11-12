// Room placement and corridor routing (spec 5.2 steps 4-6, spec-layouts.md sections 4-5).
//
// The big picture, for readers new to level generation:
//
// Every layout here is a TREE DRAWING. Each folder's room sits next to the rooms of its
// subfolders, and each folder's whole subtree (the folder plus everything under it) is
// drawn inside its own rectangle, its "box". Boxes of different subtrees never overlap, so
// nothing in one subtree can ever touch anything in another.
//
// A folder's subfolders hang off ONE side of its room, its "branch direction". Drawn for
// direction S (down); the other directions are the same drawing turned by quarter turns:
//
//            +-------+
//            | room  |            the parent's door: middle of the branch-side wall
//            +---+---+
//                :                out tile, then the "bus": a hall 2 tiles below the wall
//       :::::::::::::::::::       that runs across to above each child's door
//       :        :        :
//    +--+--+  +--+--+  +--+--+    each child box: its room's entry door faces the bus,
//    |box 1|  |box 2|  |box 3|    with a clear straight channel up to it; boxes are
//    +-----+  +-----+  +-----+    SIB_GAP tiles apart, LEVEL_GAP below the parent's room
//
// Halls of one parent share the trunk and the bus (allowed: they leave the same room);
// halls of different parents live in different boxes, so they never cross, and every hall
// keeps at least one empty tile from every wall except right outside its own two doors.
//
// The three layouts differ only in their choices:
//   down        every folder branches S, children in name order, plain square rooms
//   right       the "down" drawing transposed (x <-> y)  -- done in generate.ts
//   procedural  the seed picks each folder's branch direction (never back toward its
//               parent), the order of its children, room aspect, gaps and offsets, so
//               every seed gives a different, twisty map with the same guarantees.
//
// Everything is integer tile coordinates; every random choice comes from a seeded stream
// named after the room (deriveRng(seed, "...:" + id)), so the same repo + seed always gives
// exactly the same map.

import { comparePaths } from "../core/paths";
import { deriveRng } from "../core/rng";
import type { Dungeon, Layout, Rect, Room } from "../core/types";
import type { RoomGroup } from "./cap";

type Side = "N" | "E" | "S" | "W";
type Placed = Pick<Dungeon, "rooms" | "corridors" | "bounds">;

const MIN_SIDE = 5;
const MAX_SIDE = 15;
const LABYRINTH_SIDE = 7;
/** Empty tiles between two sibling boxes. */
export const SIB_GAP = 3;
/** Tiles from a parent room's branch-side wall to the top of its children's boxes. */
export const LEVEL_GAP = 5;
/** Families with more children than this wrap into several rows. */
const ROW_WRAP_AFTER = 8;

const clamp = (lo: number, hi: number, v: number): number => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------
// Sizing
// ---------------------------------------------------------------------------

/** The un-jittered side of a room with `fileCount` files: clamp(5, 15, 4 + round(sqrt(n))). */
export function baseSide(fileCount: number): number {
  return clamp(MIN_SIDE, MAX_SIDE, 4 + Math.round(Math.sqrt(fileCount)));
}

/**
 * Room footprint size, INCLUDING the 1-tile wall ring (so a 5x5 room has a 3x3 floor).
 * Direct layouts: a plain baseSide square. Procedural: baseSide, then a seeded "aspect
 * jitter" makes one side 1 tile longer two times out of three so rooms are not all squares,
 * and labyrinths are always 7x7.
 */
function roomSize(g: RoomGroup, seed: string, procedural: boolean): { w: number; h: number } {
  const base = baseSide(g.fileCount);
  if (!procedural) return { w: base, h: base };
  if (g.kind === "labyrinth") return { w: LABYRINTH_SIDE, h: LABYRINTH_SIDE };
  let w = base;
  let h = base;
  const jitter = deriveRng(seed, "size:" + g.id).int(0, 2); // 0: none, 1: wider, 2: taller
  if (jitter === 1) w += 1;
  else if (jitter === 2) h += 1;
  return { w: clamp(MIN_SIDE, MAX_SIDE, w), h: clamp(MIN_SIDE, MAX_SIDE, h) };
}

// ---------------------------------------------------------------------------
// Sub-layouts and quarter turns
// ---------------------------------------------------------------------------

type XY = [number, number];

/** A door: the wall tile, plus `out`, the tile right outside it where a hall starts or ends. */
type Door = { x: number; y: number; out: XY };

/**
 * One subtree drawn in its own coordinates: its box spans (0,0) .. (w-1,h-1).
 * `entry` is the root room's door toward ITS parent (absent for the entrance); its out tile
 * may lie just outside the box, and the straight line from there to the box edge is clear.
 */
type Sub = {
  w: number;
  h: number;
  rects: { id: string; rect: Rect }[];
  doors: { room: string; x: number; y: number; to: string }[];
  halls: { from: string; to: string; tiles: XY[] }[];
  entry?: Door;
};

const SIDES: readonly Side[] = ["N", "E", "S", "W"];
const OPPOSITE: Record<Side, Side> = { N: "S", S: "N", E: "W", W: "E" };
/** Quarter turns clockwise that bring a branch direction to S (down). */
const TURNS_TO_S: Record<Side, number> = { S: 0, E: 1, N: 2, W: 3 };
/** `side` after `k` clockwise quarter turns. */
const turnSide = (side: Side, k: number): Side => SIDES[(SIDES.indexOf(side) + k) % 4] as Side;

/** Moves a point/door/rect/sub by (dx, dy). */
function shiftXY([x, y]: XY, dx: number, dy: number): XY {
  return [x + dx, y + dy];
}

/**
 * One clockwise quarter turn of a whole sub-layout. On a box of height H, the point (x, y)
 * goes to (H-1-y, x); a rect (x, y, w, h) goes to (H-y-h, x, h, w); the box becomes h x w.
 */
function turnOnce(s: Sub): Sub {
  const H = s.h;
  const p = ([x, y]: XY): XY => [H - 1 - y, x];
  return {
    w: s.h,
    h: s.w,
    rects: s.rects.map(({ id, rect: r }) => ({
      id,
      rect: { x: H - r.y - r.h, y: r.x, w: r.h, h: r.w },
    })),
    doors: s.doors.map((d) => {
      const [x, y] = p([d.x, d.y]);
      return { room: d.room, x, y, to: d.to };
    }),
    halls: s.halls.map((c) => ({ from: c.from, to: c.to, tiles: c.tiles.map(p) })),
    ...(s.entry ? { entry: { ...pointOf(p([s.entry.x, s.entry.y])), out: p(s.entry.out) } } : {}),
  };
}

const pointOf = ([x, y]: XY): { x: number; y: number } => ({ x, y });

/** `k` clockwise quarter turns (k = 0..3). */
function turn(s: Sub, k: number): Sub {
  let out = s;
  for (let i = 0; i < ((k % 4) + 4) % 4; i++) out = turnOnce(out);
  return out;
}

// ---------------------------------------------------------------------------
// The tree drawing
// ---------------------------------------------------------------------------

type Ctx = {
  seed: string;
  procedural: boolean;
  children: Map<string, RoomGroup[]>;
};

/**
 * Draws the subtree of `g`. `entrySide` is the side of g's room that faces its parent
 * (undefined for the entrance); `dir` is g's branch direction (never equal to entrySide).
 * Works in a "frame" turned so that `dir` points down (S), then turns the result back.
 */
function drawSubtree(g: RoomGroup, entrySide: Side | undefined, dir: Side, ctx: Ctx): Sub {
  const rng = deriveRng(ctx.seed, "branch:" + g.id);
  const jitter = (lo: number, hi: number): number => (ctx.procedural ? rng.int(lo, hi) : 0);

  // Children: name order (direct) or a seeded shuffle (procedural), each with its own
  // branch direction: down (direct) or any side but the one facing back to g (procedural).
  let kids = [...(ctx.children.get(g.id) ?? [])];
  if (ctx.procedural) kids = rng.shuffle(kids);
  const kidEntry = OPPOSITE[dir];
  const kidSubs = kids.map((k) => {
    const options = SIDES.filter((s) => s !== kidEntry);
    const kDir = ctx.procedural
      ? (options[deriveRng(ctx.seed, "dir:" + k.id).int(0, options.length - 1)] as Side)
      : "S";
    return { g: k, sub: drawSubtree(k, kidEntry, kDir, ctx) };
  });

  // Into the frame: turn so `dir` is S. The children's entries all face N there.
  const t = TURNS_TO_S[dir];
  const size = roomSize(g, ctx.seed, ctx.procedural);
  const w = t % 2 === 0 ? size.w : size.h;
  const h = t % 2 === 0 ? size.h : size.w;
  const frameKids = kidSubs.map(({ g: k, sub }) => ({ g: k, sub: turn(sub, t) }));

  const rects: Sub["rects"] = [];
  const doors: Sub["doors"] = [];
  const halls: Sub["halls"] = [];
  let rx = 0; // the room's x in the frame; its y is 0

  if (frameKids.length > 0) {
    // Children's boxes in rows. A small family is one row; a big one (more than
    // ROW_WRAP_AFTER children) wraps into several rows of about the same width, so a folder
    // with 150 subfolders becomes a block instead of one endless line.
    const area = frameKids.reduce((n, k) => n + (k.sub.w + SIB_GAP) * (k.sub.h + LEVEL_GAP), 0);
    const widest = Math.max(...frameKids.map((k) => k.sub.w));
    const maxRow =
      frameKids.length <= ROW_WRAP_AFTER ? Infinity : Math.max(widest, Math.ceil(Math.sqrt(area)));
    type Placed = { g: RoomGroup; sub: Sub; x: number };
    const rows: Placed[][] = [[]];
    let x = 0;
    for (const k of frameKids) {
      let row = rows[rows.length - 1] as Placed[];
      if (row.length > 0 && x + k.sub.w > maxRow) {
        row = [];
        rows.push(row);
        x = 0;
      }
      row.push({ ...k, x });
      x += k.sub.w + SIB_GAP + jitter(0, 2);
    }
    // Centre each row under the widest one.
    const rowEnd = (row: Placed[]): number => {
      const last = row[row.length - 1] as Placed;
      return last.x + last.sub.w - 1;
    };
    const widestRow = Math.max(...rows.map(rowEnd));
    for (const row of rows) {
      const shift = (widestRow - rowEnd(row)) >> 1;
      for (const p of row) p.x += shift;
    }

    // Vertical positions: row 0 sits LEVEL_GAP below the room's bottom wall (y = h - 1); each
    // later row LEVEL_GAP below the bottom of the row above. Bus r runs 2 tiles above row r.
    const rowY: number[] = [];
    const busY: number[] = [];
    let above = h - 1; // bottom of whatever is above the next row
    for (const row of rows) {
      busY.push(above + 2);
      const y = above + LEVEL_GAP + jitter(0, 2);
      rowY.push(y);
      above = y + Math.max(...row.map((p) => p.sub.h)) - 1;
    }
    const doorX = (p: Placed): number => p.x + (p.sub.entry as Door).out[0];

    // The room is centred over the first row's doors (plus a seeded nudge).
    const row0 = rows[0] as Placed[];
    const first = doorX(row0[0] as Placed);
    const last = doorX(row0[row0.length - 1] as Placed);
    const half = (w - 1) >> 1;
    rx = ((first + last) >> 1) - half + jitter(-2, 2);
    const dx = rx + half; // the branch door, in the middle of the bottom wall

    /**
     * Columns where a hall can drop through row r to the next bus: the middle of each gap
     * between two boxes, and 2 tiles beyond either end of the row (one free tile each side).
     */
    const passes = (row: Placed[]): number[] => {
      const out = [(row[0] as Placed).x - 2];
      for (let i = 0; i + 1 < row.length; i++) {
        const a = row[i] as Placed;
        out.push(a.x + a.sub.w + 1);
      }
      out.push(rowEnd(row) + 2);
      return out;
    };

    rows.forEach((row, r) => {
      for (const p of row) {
        const entry = p.sub.entry as Door;
        const oy = rowY[r] as number;
        // The child's whole subtree, moved into place.
        for (const q of p.sub.rects)
          rects.push({ id: q.id, rect: { ...q.rect, x: q.rect.x + p.x, y: q.rect.y + oy } });
        for (const d of p.sub.doors) doors.push({ ...d, x: d.x + p.x, y: d.y + oy });
        for (const c of p.sub.halls)
          halls.push({ ...c, tiles: c.tiles.map((xy) => shiftXY(xy, p.x, oy)) });

        // The hall: out of the branch door, down to bus 0, then for each row above the
        // child's row: along the bus to the nearest pass column and down it to the next bus;
        // finally along the last bus and down into the child's door.
        const ex = doorX(p);
        const tiles: XY[] = [[dx, h]];
        let cx = dx;
        let cy = h;
        const goTo = (tx: number, ty: number): void => {
          while (cy !== ty) {
            cy += ty > cy ? 1 : -1;
            tiles.push([cx, cy]);
          }
          while (cx !== tx) {
            cx += tx > cx ? 1 : -1;
            tiles.push([cx, cy]);
          }
        };
        goTo(dx, busY[0] as number);
        for (let k = 0; k < r; k++) {
          const options = passes(rows[k] as Placed[]);
          let px = options[0] as number;
          for (const o of options) if (Math.abs(o - ex) < Math.abs(px - ex)) px = o;
          goTo(px, cy); // along bus k
          goTo(px, busY[k + 1] as number); // down the pass column
        }
        goTo(ex, cy); // along the child's bus
        goTo(ex, entry.out[1] + oy); // down to the child's door
        halls.push({ from: g.id, to: p.g.id, tiles });
        doors.push({ room: g.id, x: dx, y: h - 1, to: p.g.id });
        doors.push({ room: p.g.id, x: entry.x + p.x, y: entry.y + oy, to: g.id });
      }
    });
  }
  rects.push({ id: g.id, rect: { x: rx, y: 0, w, h } });

  // The door toward g's parent, on the frame side that entrySide turns into (never S).
  let entry: Door | undefined;
  if (entrySide !== undefined) {
    const side = turnSide(entrySide, t);
    const ex = clamp(rx + 1, rx + w - 2, rx + ((w - 1) >> 1) + jitter(-1, 1));
    const ey = clamp(1, h - 2, ((h - 1) >> 1) + jitter(-1, 1));
    if (side === "N") entry = { x: ex, y: 0, out: [ex, -1] };
    else if (side === "E") entry = { x: rx + w - 1, y: ey, out: [rx + w, ey] };
    else entry = { x: rx, y: ey, out: [rx - 1, ey] }; // W
  }

  // Normalise the frame so the box starts at (0, 0), then turn back to world orientation.
  let x0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const { rect } of rects) {
    x0 = Math.min(x0, rect.x);
    x1 = Math.max(x1, rect.x + rect.w - 1);
    y1 = Math.max(y1, rect.y + rect.h - 1);
  }
  for (const c of halls)
    for (const [x, y] of c.tiles) {
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  const frame: Sub = {
    w: x1 - x0 + 1,
    h: y1 + 1,
    rects: rects.map((r) => ({ id: r.id, rect: { ...r.rect, x: r.rect.x - x0 } })),
    doors: doors.map((d) => ({ ...d, x: d.x - x0 })),
    halls: halls.map((c) => ({ ...c, tiles: c.tiles.map((xy) => shiftXY(xy, -x0, 0)) })),
    ...(entry ? { entry: { x: entry.x - x0, y: entry.y, out: shiftXY(entry.out, -x0, 0) } } : {}),
  };
  return turn(frame, (4 - t) % 4);
}

/**
 * Lays out room groups and connects them. `groups` must contain exactly one entrance (no
 * parentId); every other group's parentId must name another group. Deterministic for a
 * given (groups, seed, layout). `layout` is "procedural" or "down" ("right" is "down"
 * transposed, see generate.ts).
 */
export function placeRooms(
  groups: RoomGroup[],
  seed: string,
  layout: Exclude<Layout, "right"> = "procedural",
): Placed {
  const children = new Map<string, RoomGroup[]>();
  let entrance: RoomGroup | undefined;
  for (const g of groups) {
    if (g.parentId === undefined) {
      entrance = g;
      continue;
    }
    const list = children.get(g.parentId);
    if (list) list.push(g);
    else children.set(g.parentId, [g]);
  }
  if (!entrance) throw new Error("placeRooms: no entrance group");
  for (const list of children.values()) list.sort((a, b) => comparePaths(a.id, b.id));

  const procedural = layout === "procedural";
  const rootDir: Side = procedural
    ? (SIDES[deriveRng(seed, "dir:" + entrance.id).int(0, 3)] as Side)
    : "S";
  const sub = drawSubtree(entrance, undefined, rootDir, { seed, procedural, children });

  const rectOf = new Map(sub.rects.map((r) => [r.id, r.rect]));
  const doorsOf = new Map<string, Room["doors"]>(groups.map((g) => [g.id, []]));
  // Doors in hall order (parent door, then child door), as the halls were drawn.
  for (const d of sub.doors) doorsOf.get(d.room)?.push({ x: d.x, y: d.y, to: d.to });

  const rooms: Room[] = groups.map((g) => {
    // Built field by field in a fixed order so JSON.stringify is byte-stable;
    // the entrance has no `parent` key at all (rather than `parent: undefined`).
    const base = {
      id: g.id,
      folders: [...g.folders],
      kind: g.kind,
      rect: rectOf.get(g.id) as Rect,
    };
    const rest = { doors: doorsOf.get(g.id) ?? [], fileCount: g.fileCount, bytes: g.bytes };
    return g.parentId === undefined
      ? { ...base, ...rest }
      : { ...base, parent: g.parentId, ...rest };
  });
  rooms.sort((a, b) => comparePaths(a.id, b.id));
  // Halls in breadth-first order from the entrance, so the list reads top-down.
  const depth = new Map<string, number>([[entrance.id, 0]]);
  const queue = [entrance];
  for (let i = 0; i < queue.length; i++) {
    const g = queue[i] as RoomGroup;
    for (const k of children.get(g.id) ?? []) {
      depth.set(k.id, (depth.get(g.id) as number) + 1);
      queue.push(k);
    }
  }
  const corridors = [...sub.halls].sort(
    (a, b) => (depth.get(a.to) as number) - (depth.get(b.to) as number) || comparePaths(a.to, b.to),
  );
  return { rooms, corridors, bounds: { w: sub.w, h: sub.h } };
}
