// Room placement and corridor routing (spec 5.2 steps 4-6).
//
// The big picture, for readers new to level generation:
//
//   1. SIZE every room from how many files it holds (bigger folder => bigger room).
//   2. PLACE rooms by "growing" the map outward from the entrance, following the
//      folder tree: a folder's room is put right next to its parent folder's room.
//      Rooms are processed breadth-first (all children of the entrance, then all
//      grandchildren, ...), so the map spreads out in rings like the tree does.
//   3. CONNECT each parent/child pair: a door on each room's facing wall, and a
//      corridor between the two doors found by a breadth-first search (BFS) over
//      the tile grid that walks around every room.
//   4. NORMALIZE: shift everything so the top-left of the map is tile (0, 0).
//
// Everything is integer tile coordinates and every random choice comes from a
// seeded stream named after the room (deriveRng(seed, "place:" + id)), so the
// same repo + seed always gives exactly the same map, and changing one folder
// mostly leaves the random choices for other rooms untouched.

import { comparePaths } from "../core/paths";
import { deriveRng } from "../core/rng";
import type { Dungeon, Rect, Room } from "../core/types";
import type { RoomGroup } from "./cap";

type Side = "N" | "E" | "S" | "W";
type Placed = Pick<Dungeon, "rooms" | "corridors" | "bounds">;

const MIN_SIDE = 5;
const MAX_SIDE = 15;
const LABYRINTH_SIDE = 7;
/** Corridor search boxes are the rooms' bounding box grown by this many tiles. */
const SEARCH_PAD = 8;
/** Spiral fallback gives up past this ring (should never happen in practice). */
const MAX_SPIRAL_RING = 4000;

const clamp = (lo: number, hi: number, v: number): number => (v < lo ? lo : v > hi ? hi : v);

// ---------------------------------------------------------------------------
// Step 1: sizing
// ---------------------------------------------------------------------------

/**
 * Room footprint size, INCLUDING the 1-tile wall ring (so a 5x5 room has a 3x3 floor).
 * Side = clamp(5, 15, 4 + round(sqrt(fileCount))), then a seeded "aspect jitter"
 * makes one side 1 tile longer two times out of three so rooms are not all squares.
 * Labyrinths are always 7x7.
 */
function roomSize(g: RoomGroup, seed: string): { w: number; h: number } {
  if (g.kind === "labyrinth") return { w: LABYRINTH_SIDE, h: LABYRINTH_SIDE };
  const base = clamp(MIN_SIDE, MAX_SIDE, 4 + Math.round(Math.sqrt(g.fileCount)));
  let w = base;
  let h = base;
  const jitter = deriveRng(seed, "size:" + g.id).int(0, 2); // 0: none, 1: wider, 2: taller
  if (jitter === 1) w += 1;
  else if (jitter === 2) h += 1;
  return { w: clamp(MIN_SIDE, MAX_SIDE, w), h: clamp(MIN_SIDE, MAX_SIDE, h) };
}

// ---------------------------------------------------------------------------
// Occupancy: which parts of the grid are already taken by rooms?
// ---------------------------------------------------------------------------

/**
 * A "bucket grid" spatial index. The plane is cut into 16x16-tile chunks; each
 * chunk remembers which rooms touch it. To test a candidate rect we only look at
 * rooms in the chunks the candidate covers, instead of every room placed so far.
 */
class RectIndex {
  private readonly buckets = new Map<number, Rect[]>();

  /** Chunk coordinate of a tile coordinate (>> 4 is floor-divide by 16, also for negatives). */
  private static key(cx: number, cy: number): number {
    // Pack two chunk coordinates into one number; offsets keep both parts positive.
    return (cx + 32768) * 65536 + (cy + 32768);
  }

  add(r: Rect): void {
    for (let cx = r.x >> 4; cx <= (r.x + r.w - 1) >> 4; cx++) {
      for (let cy = r.y >> 4; cy <= (r.y + r.h - 1) >> 4; cy++) {
        const k = RectIndex.key(cx, cy);
        const list = this.buckets.get(k);
        if (list) list.push(r);
        else this.buckets.set(k, [r]);
      }
    }
  }

  /**
   * True when `r` can be placed: grown by a 1-tile margin on every side, it must not
   * touch any existing room. That guarantees at least one empty tile between rooms
   * (also diagonally), so corridors can always squeeze past.
   */
  isFree(r: Rect): boolean {
    const x0 = r.x - 1;
    const y0 = r.y - 1;
    const x1 = r.x + r.w; // inclusive edge of the grown rect
    const y1 = r.y + r.h;
    for (let cx = x0 >> 4; cx <= x1 >> 4; cx++) {
      for (let cy = y0 >> 4; cy <= y1 >> 4; cy++) {
        const list = this.buckets.get(RectIndex.key(cx, cy));
        if (!list) continue;
        for (const o of list) {
          if (x0 < o.x + o.w && o.x <= x1 && y0 < o.y + o.h && o.y <= y1) return false;
        }
      }
    }
    return true;
  }
}

// ---------------------------------------------------------------------------
// Step 2: placement
// ---------------------------------------------------------------------------

/**
 * Where a child of size (w, h) goes when put on `side` of `parent`, `gap` empty
 * tiles away, slid `offset` tiles along that side (offset 0 = centred on the parent).
 */
function besideRect(
  parent: Rect,
  w: number,
  h: number,
  side: Side,
  gap: number,
  offset: number,
): Rect {
  const alongX = parent.x + ((parent.w - w) >> 1) + offset; // centred, then slid
  const alongY = parent.y + ((parent.h - h) >> 1) + offset;
  switch (side) {
    case "N":
      return { x: alongX, y: parent.y - gap - h, w, h };
    case "S":
      return { x: alongX, y: parent.y + parent.h + gap, w, h };
    case "E":
      return { x: parent.x + parent.w + gap, y: alongY, w, h };
    case "W":
      return { x: parent.x - gap - w, y: alongY, w, h };
  }
}

/**
 * Finds a spot for a child room next to its parent.
 *
 * First try: the four sides of the parent in a seeded random order. On each side
 * leave a 2-4 tile gap (room for a short corridor) and slide the child along the
 * side, trying offsets 0, +1, -1, +2, -2, ... until it fits.
 *
 * Fallback (the parent is boxed in): walk outward in square rings around the
 * parent's centre and take the first free top-left position.
 *
 * Returns the rect plus which wall of the parent faces the child (for the doors).
 */
function findSpot(
  parent: Rect,
  w: number,
  h: number,
  id: string,
  seed: string,
  index: RectIndex,
): { rect: Rect; side: Side } {
  const rng = deriveRng(seed, "place:" + id);
  const sides = rng.shuffle<Side>(["N", "E", "S", "W"]);
  for (const side of sides) {
    const gap = rng.int(2, 4);
    const maxOffset = side === "N" || side === "S" ? parent.w + w : parent.h + h;
    for (let step = 0; step <= 2 * maxOffset; step++) {
      // step 0,1,2,3,4,... -> offset 0,+1,-1,+2,-2,...
      const offset = step % 2 === 1 ? (step + 1) / 2 : -(step / 2);
      const rect = besideRect(parent, w, h, side, gap, offset);
      if (index.isFree(rect)) return { rect, side };
    }
  }

  // Square spiral: ring r is the square of tiles at distance exactly r from the
  // centre. Visit it clockwise starting from its top-left corner.
  const cx = parent.x + (parent.w >> 1);
  const cy = parent.y + (parent.h >> 1);
  const tryAt = (x: number, y: number): Rect | undefined => {
    const rect = { x, y, w, h };
    return index.isFree(rect) ? rect : undefined;
  };
  for (let r = 1; r <= MAX_SPIRAL_RING; r++) {
    let found: Rect | undefined;
    for (let x = cx - r; x <= cx + r && !found; x++) found = tryAt(x, cy - r); // top, left->right
    for (let y = cy - r + 1; y <= cy + r && !found; y++) found = tryAt(cx + r, y); // right, down
    for (let x = cx + r - 1; x >= cx - r && !found; x--) found = tryAt(x, cy + r); // bottom, right->left
    for (let y = cy + r - 1; y > cy - r && !found; y--) found = tryAt(cx - r, y); // left, up
    if (found) return { rect: found, side: facingSide(parent, found) };
  }
  throw new Error(`placeRooms: no free spot for ${id} within ${MAX_SPIRAL_RING} rings`);
}

/**
 * Which wall of `from` faces `to`: compare the centres along each axis and pick the
 * axis with the larger distance (horizontal on a tie). Centres are doubled
 * (2x + w) so everything stays an integer.
 */
function facingSide(from: Rect, to: Rect): Side {
  const dx = 2 * to.x + to.w - (2 * from.x + from.w);
  const dy = 2 * to.y + to.h - (2 * from.y + from.h);
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? "E" : "W";
  return dy >= 0 ? "S" : "N";
}

const OPPOSITE: Record<Side, Side> = { N: "S", S: "N", E: "W", W: "E" };

// ---------------------------------------------------------------------------
// Step 3: doors and corridors
// ---------------------------------------------------------------------------

/**
 * A door on wall `side` of `room`, at the wall tile closest to the centre of
 * `other`, but never a corner tile (corners are where two walls meet).
 * Also returns `out`: the tile just outside the door, where the corridor starts.
 */
function doorOn(
  room: Rect,
  side: Side,
  other: Rect,
): { x: number; y: number; out: [number, number] } {
  // Centre tile of the other room (rounded down when its side is even).
  const tx = clamp(room.x + 1, room.x + room.w - 2, other.x + ((other.w - 1) >> 1));
  const ty = clamp(room.y + 1, room.y + room.h - 2, other.y + ((other.h - 1) >> 1));
  switch (side) {
    case "N":
      return { x: tx, y: room.y, out: [tx, room.y - 1] };
    case "S":
      return { x: tx, y: room.y + room.h - 1, out: [tx, room.y + room.h] };
    case "W":
      return { x: room.x, y: ty, out: [room.x - 1, ty] };
    case "E":
      return { x: room.x + room.w - 1, y: ty, out: [room.x + room.w, ty] };
  }
}

/**
 * The corridor router. Holds one flat grid covering every room plus padding, with
 * room tiles marked as blocked, and runs breadth-first searches on it.
 *
 * BFS in one paragraph: start from one tile, visit all its free neighbours, then all
 * of THEIR unvisited free neighbours, and so on, like a ripple. The first time the
 * ripple reaches the target, following the "came from" links back gives a shortest
 * path. Neighbours are always tried in the order N, E, S, W, so ties between
 * equally short paths are broken the same way on every machine.
 */
class Router {
  private readonly x0: number;
  private readonly y0: number;
  private readonly width: number;
  private readonly height: number;
  private readonly blocked: Uint8Array; // 1 = a room tile
  private readonly seenStamp: Int32Array; // == stamp when visited by the current search
  private readonly cameFrom: Int32Array;
  private readonly queue: Int32Array;
  private stamp = 0;

  constructor(
    rects: readonly Rect[],
    private readonly all: { x0: number; y0: number; x1: number; y1: number },
  ) {
    this.x0 = all.x0;
    this.y0 = all.y0;
    this.width = all.x1 - all.x0 + 1;
    this.height = all.y1 - all.y0 + 1;
    const size = this.width * this.height;
    this.blocked = new Uint8Array(size);
    this.seenStamp = new Int32Array(size);
    this.cameFrom = new Int32Array(size);
    this.queue = new Int32Array(size);
    for (const r of rects) {
      for (let y = r.y; y < r.y + r.h; y++) {
        const row = (y - this.y0) * this.width - this.x0;
        this.blocked.fill(1, row + r.x, row + r.x + r.w);
      }
    }
  }

  /**
   * Shortest free path between two tiles (both included). Tries the box around the
   * two rooms first (cheap), then the whole map; throws if even that fails.
   */
  route(a: Rect, b: Rect, start: [number, number], end: [number, number]): [number, number][] {
    const near = {
      x0: Math.max(this.all.x0, Math.min(a.x, b.x) - SEARCH_PAD),
      y0: Math.max(this.all.y0, Math.min(a.y, b.y) - SEARCH_PAD),
      x1: Math.min(this.all.x1, Math.max(a.x + a.w, b.x + b.w) - 1 + SEARCH_PAD),
      y1: Math.min(this.all.y1, Math.max(a.y + a.h, b.y + b.h) - 1 + SEARCH_PAD),
    };
    const path = this.bfs(start, end, near) ?? this.bfs(start, end, this.all);
    if (!path) throw new Error(`placeRooms: no corridor path from ${start} to ${end}`);
    return path;
  }

  private bfs(
    start: [number, number],
    end: [number, number],
    box: { x0: number; y0: number; x1: number; y1: number },
  ): [number, number][] | undefined {
    const W = this.width;
    const idx = (x: number, y: number): number => (y - this.y0) * W + (x - this.x0);
    const s = idx(start[0], start[1]);
    const e = idx(end[0], end[1]);
    if (this.blocked[s] || this.blocked[e]) return undefined;

    this.stamp += 1; // a fresh stamp = "nothing visited yet", without clearing the array
    const stamp = this.stamp;
    this.seenStamp[s] = stamp;
    this.queue[0] = s;
    let head = 0;
    let tail = 1;
    let found = s === e;
    while (head < tail && !found) {
      const cur = this.queue[head++] as number;
      const x = (cur % W) + this.x0;
      const y = Math.floor(cur / W) + this.y0;
      // Neighbours in fixed order: N, E, S, W.
      for (let n = 0; n < 4; n++) {
        const nx = n === 1 ? x + 1 : n === 3 ? x - 1 : x;
        const ny = n === 0 ? y - 1 : n === 2 ? y + 1 : y;
        if (nx < box.x0 || nx > box.x1 || ny < box.y0 || ny > box.y1) continue;
        const ni = cur + (nx - x) + (ny - y) * W;
        if (this.blocked[ni] || this.seenStamp[ni] === stamp) continue;
        this.seenStamp[ni] = stamp;
        this.cameFrom[ni] = cur;
        this.queue[tail++] = ni;
        if (ni === e) {
          found = true;
          break;
        }
      }
    }
    if (!found) return undefined;

    // Walk the "came from" links back from the end, then reverse.
    const path: [number, number][] = [];
    for (let cur = e; ; cur = this.cameFrom[cur] as number) {
      path.push([(cur % W) + this.x0, Math.floor(cur / W) + this.y0]);
      if (cur === s) break;
    }
    return path.reverse();
  }
}

// ---------------------------------------------------------------------------
// The whole pipeline
// ---------------------------------------------------------------------------

/**
 * Lays out room groups on the tile grid and connects them (spec 5.2 steps 4-6).
 * `groups` must contain exactly one entrance (no parentId); every other group's
 * parentId must name another group. Deterministic for a given (groups, seed).
 */
export function placeRooms(groups: RoomGroup[], seed: string): Placed {
  // Children of each group, in comparePaths order of id.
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

  // --- Placement, breadth-first from the entrance -------------------------
  const index = new RectIndex();
  const rects = new Map<string, Rect>();
  const order: RoomGroup[] = []; // placement order
  const sides = new Map<string, Side>(); // child id -> wall of its parent that faces it

  const size0 = roomSize(entrance, seed);
  const entranceRect = { x: 0, y: 0, ...size0 };
  rects.set(entrance.id, entranceRect);
  index.add(entranceRect);
  order.push(entrance);

  // `order` doubles as the BFS queue: rooms are appended as they are placed.
  for (let head = 0; head < order.length; head++) {
    const parent = order[head] as RoomGroup;
    const parentRect = rects.get(parent.id) as Rect;
    for (const child of children.get(parent.id) ?? []) {
      const { w, h } = roomSize(child, seed);
      const { rect, side } = findSpot(parentRect, w, h, child.id, seed, index);
      rects.set(child.id, rect);
      sides.set(child.id, side);
      index.add(rect);
      order.push(child);
    }
  }

  // --- Doors and corridors, in placement order ----------------------------
  // Routed only after every room exists, so no later room can land on a corridor.
  let bx0 = Infinity;
  let by0 = Infinity;
  let bx1 = -Infinity;
  let by1 = -Infinity;
  for (const r of rects.values()) {
    bx0 = Math.min(bx0, r.x);
    by0 = Math.min(by0, r.y);
    bx1 = Math.max(bx1, r.x + r.w - 1);
    by1 = Math.max(by1, r.y + r.h - 1);
  }
  const router = new Router([...rects.values()], {
    x0: bx0 - SEARCH_PAD,
    y0: by0 - SEARCH_PAD,
    x1: bx1 + SEARCH_PAD,
    y1: by1 + SEARCH_PAD,
  });

  const doors = new Map<string, Room["doors"]>(groups.map((g) => [g.id, []]));
  const corridors: Dungeon["corridors"] = [];
  for (const child of order) {
    if (child.parentId === undefined) continue;
    const pRect = rects.get(child.parentId) as Rect;
    const cRect = rects.get(child.id) as Rect;
    const side = sides.get(child.id) as Side;
    const pDoor = doorOn(pRect, side, cRect);
    const cDoor = doorOn(cRect, OPPOSITE[side], pRect);
    doors.get(child.parentId)?.push({ x: pDoor.x, y: pDoor.y, to: child.id });
    doors.get(child.id)?.push({ x: cDoor.x, y: cDoor.y, to: child.parentId });
    const tiles = router.route(pRect, cRect, pDoor.out, cDoor.out);
    corridors.push({ from: child.parentId, to: child.id, tiles });
  }

  // --- Normalize: shift so the smallest x and y are 0 ---------------------
  let minX = bx0;
  let minY = by0;
  let maxX = bx1;
  let maxY = by1;
  for (const c of corridors) {
    for (const [x, y] of c.tiles) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  for (const r of rects.values()) {
    r.x -= minX;
    r.y -= minY;
  }
  for (const list of doors.values()) {
    for (const d of list) {
      d.x -= minX;
      d.y -= minY;
    }
  }
  for (const c of corridors) {
    for (const t of c.tiles) {
      t[0] -= minX;
      t[1] -= minY;
    }
  }

  const rooms: Room[] = groups.map((g) => {
    // Built field by field in a fixed order so JSON.stringify is byte-stable;
    // the entrance has no `parent` key at all (rather than `parent: undefined`).
    const base = { id: g.id, folders: [...g.folders], kind: g.kind, rect: rects.get(g.id) as Rect };
    const rest = { doors: doors.get(g.id) ?? [], fileCount: g.fileCount, bytes: g.bytes };
    return g.parentId === undefined
      ? { ...base, ...rest }
      : { ...base, parent: g.parentId, ...rest };
  });
  rooms.sort((a, b) => comparePaths(a.id, b.id));

  return { rooms, corridors, bounds: { w: maxX - minX + 1, h: maxY - minY + 1 } };
}
