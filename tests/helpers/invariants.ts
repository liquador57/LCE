// Corridor and interior invariants (spec-layouts.md section 7), shared by the generator tests.
//
// Each checker returns a list of human-readable violations; an empty list means "clean".
// The rules, in short:
//   halo    - a corridor tile may touch a room's wall only at the one tile right outside a door
//             that this corridor starts or ends at
//   overlap - two corridors may share a tile only if they leave the same parent room
//             (the direct layouts share one trunk per parent)
//   inside  - no corridor tile lies inside a room rectangle
//   shape   - a corridor is one unbroken 4-connected path from the parent's door to the child's door
import type { Dungeon, Rect, Room } from "../../src/core/types";
import type { RoomInterior } from "../../src/generator/interior";

type XY = { x: number; y: number };

/** The tile one step outward from a door on the edge of `r` (null when the door is not on a side wall). */
export function doorOut(r: Rect, d: XY): XY | null {
  const right = r.x + r.w - 1;
  const bottom = r.y + r.h - 1;
  const onX = d.x > r.x && d.x < right; // not a corner
  const onY = d.y > r.y && d.y < bottom;
  if (d.y === r.y && onX) return { x: d.x, y: d.y - 1 };
  if (d.y === bottom && onX) return { x: d.x, y: d.y + 1 };
  if (d.x === r.x && onY) return { x: d.x - 1, y: d.y };
  if (d.x === right && onY) return { x: d.x + 1, y: d.y };
  return null;
}

const key = (x: number, y: number): string => `${x},${y}`;

export function checkCorridors(d: Dungeon): string[] {
  const out: string[] = [];
  const byId = new Map<string, Room>(d.rooms.map((r) => [r.id, r]));

  // Which room owns each room tile.
  const owner = new Map<string, string>();
  for (const r of d.rooms) {
    for (let y = r.rect.y; y < r.rect.y + r.rect.h; y++)
      for (let x = r.rect.x; x < r.rect.x + r.rect.w; x++) owner.set(key(x, y), r.id);
  }

  // Which parents (corridor `from`) use each corridor tile.
  const users = new Map<string, Set<string>>();

  for (const c of d.corridors) {
    const name = `${c.from}→${c.to}`;
    const from = byId.get(c.from);
    const to = byId.get(c.to);
    if (!from || !to) {
      out.push(`shape ${name}: unknown room`);
      continue;
    }
    const pDoor = from.doors.find((x) => x.to === c.to);
    const cDoor = to.doors.find((x) => x.to === c.from);
    const pOut = pDoor ? doorOut(from.rect, pDoor) : null;
    const cOut = cDoor ? doorOut(to.rect, cDoor) : null;
    if (!pOut || !cOut) {
      out.push(`shape ${name}: missing door or door not on a side wall`);
      continue;
    }
    // The tiles where this corridor may touch a wall, and whose wall it may touch.
    const allowed = new Map<string, string>([
      [key(pOut.x, pOut.y), from.id],
      [key(cOut.x, cOut.y), to.id],
    ]);

    // shape
    const first = c.tiles[0];
    const last = c.tiles[c.tiles.length - 1];
    if (!first || !last) {
      out.push(`shape ${name}: no tiles`);
      continue;
    }
    if (first[0] !== pOut.x || first[1] !== pOut.y)
      out.push(`shape ${name}: does not start outside the parent's door`);
    if (last[0] !== cOut.x || last[1] !== cOut.y)
      out.push(`shape ${name}: does not end outside the child's door`);
    const seen = new Set<string>();
    c.tiles.forEach(([x, y], i) => {
      const k = key(x, y);
      if (seen.has(k)) out.push(`shape ${name}: tile ${k} repeated`);
      seen.add(k);
      const prev = c.tiles[i - 1];
      if (prev && Math.abs(prev[0] - x) + Math.abs(prev[1] - y) !== 1)
        out.push(`shape ${name}: gap before ${k}`);
    });

    for (const [x, y] of c.tiles) {
      const k = key(x, y);
      // inside
      const inRoom = owner.get(k);
      if (inRoom !== undefined) {
        out.push(`inside ${name}: tile ${k} is inside room ${inRoom}`);
        continue;
      }
      // halo
      const okRoom = allowed.get(k);
      for (const [nx, ny] of [
        [x, y - 1],
        [x + 1, y],
        [x, y + 1],
        [x - 1, y],
      ] as const) {
        const touched = owner.get(key(nx, ny));
        if (touched !== undefined && touched !== okRoom) {
          out.push(`halo ${name}: tile ${k} touches the wall of ${touched}`);
          break;
        }
      }
      // overlap bookkeeping
      const set = users.get(k) ?? new Set<string>();
      set.add(c.from);
      users.set(k, set);
    }
  }

  for (const [k, set] of users) {
    if (set.size > 1) out.push(`overlap: tile ${k} is used by halls from ${[...set].join(", ")}`);
  }
  return out;
}

/** True when the two rects overlap or touch (share an edge or a corner). */
function touchOrOverlap(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/**
 * Room interiors have no corridors: walkable space is the hall plus one "vestibule" cell in front
 * of each chamber door. So the same idea becomes:
 *   inside - hall and chambers never overlap
 *   halo   - a chamber never touches the hall or another chamber (not even at a corner)
 *   shape  - each door is on a side wall of its chamber and the cell outside it touches the hall
 *            (that cell is the only place a chamber wall meets walkable space)
 */
export function checkInterior(i: RoomInterior): string[] {
  const out: string[] = [];
  const hallFloor: Rect = { x: i.hall.x, y: i.hall.y, w: i.hall.w, h: i.hall.h };
  i.chambers.forEach((c, n) => {
    const name = `chamber ${c.path}`;
    if (overlaps(c.rect, hallFloor)) out.push(`inside ${name}: overlaps the hall`);
    else if (touchOrOverlap(c.rect, hallFloor)) out.push(`halo ${name}: touches the hall`);
    for (let m = n + 1; m < i.chambers.length; m++) {
      const o = i.chambers[m] as (typeof i.chambers)[number];
      if (overlaps(c.rect, o.rect)) out.push(`inside ${name}: overlaps chamber ${o.path}`);
      else if (touchOrOverlap(c.rect, o.rect)) out.push(`halo ${name}: touches chamber ${o.path}`);
    }
    const o = doorOut(c.rect, c.door);
    if (!o) {
      out.push(`shape ${name}: door not on a side wall`);
      return;
    }
    const nextToHall =
      o.x >= hallFloor.x &&
      o.x < hallFloor.x + hallFloor.w &&
      (o.y === hallFloor.y - 1 || o.y === hallFloor.y + hallFloor.h);
    if (!nextToHall) out.push(`shape ${name}: the cell outside its door does not touch the hall`);
  });
  return out;
}

/**
 * For layouts that allow the rare crossing (procedural, user-approved): every tile shared by
 * two halls must be a clean crossroads. One hall passes straight through it horizontally, the
 * other straight through vertically, and no two shared tiles are next to each other (so no
 * hall runs along or merges into another). Returns one string per bad crossing.
 */
export function checkCrossings(d: Dungeon): string[] {
  const out: string[] = [];
  // For each tile: the direction each hall passes through it ("h", "v" or "turn"/"end").
  const passes = new Map<string, { hall: string; from: string; dir: string }[]>();
  for (const c of d.corridors) {
    const name = `${c.from}→${c.to}`;
    c.tiles.forEach(([x, y], i) => {
      const a = c.tiles[i - 1];
      const b = c.tiles[i + 1];
      let dir = "end";
      if (a && b) {
        if (a[1] === y && b[1] === y) dir = "h";
        else if (a[0] === x && b[0] === x) dir = "v";
        else dir = "turn";
      }
      const k = key(x, y);
      const list = passes.get(k) ?? [];
      list.push({ hall: name, from: c.from, dir });
      passes.set(k, list);
    });
  }
  const shared = new Set<string>();
  for (const [k, list] of passes) {
    // Halls from the same parent may share a trunk; only different parents' halls cross.
    if (new Set(list.map((p) => p.from)).size < 2) continue;
    const firstOf = new Map<string, { hall: string; from: string; dir: string }>();
    for (const p of list) if (!firstOf.has(p.from)) firstOf.set(p.from, p);
    if (firstOf.size > 2) {
      out.push(`crossing at ${k} joins halls from ${firstOf.size} parents`);
      continue;
    }
    list.splice(0, list.length, ...firstOf.values());
    shared.add(k);
    const dirs = list.map((p) => p.dir).sort();
    if (list.length !== 2 || dirs[0] !== "h" || dirs[1] !== "v")
      out.push(
        `crossing at ${k} is not a straight crossroads: ${list.map((p) => `${p.hall} ${p.dir}`).join(", ")}`,
      );
  }
  for (const k of shared) {
    const [x, y] = k.split(",").map(Number) as [number, number];
    if (shared.has(key(x + 1, y)) || shared.has(key(x, y + 1)))
      out.push(`crossings at ${k} and a neighbour: halls run along each other`);
  }
  return out;
}

/**
 * Rooms keep at least `min` empty tiles between them (also diagonally), so halls always
 * have space to pass with a free tile on each side.
 */
export function checkRoomGaps(d: Dungeon, min: number): string[] {
  const out: string[] = [];
  const rs = d.rooms;
  for (let i = 0; i < rs.length; i++) {
    const a = (rs[i] as Room).rect;
    for (let j = i + 1; j < rs.length; j++) {
      const b = (rs[j] as Room).rect;
      const gapX = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
      const gapY = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
      if (Math.max(gapX, gapY) < min)
        out.push(`rooms ${rs[i]?.id} and ${rs[j]?.id} are closer than ${min} tiles`);
    }
  }
  return out;
}
