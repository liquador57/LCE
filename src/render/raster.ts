// The rasterizer: turns dungeon data (rectangles, doors, corridor tile lists) into a TILE GRID.
//
// A tile grid is just a 2D map stored in a flat array: the cell at (x, y) lives at index
// y * w + x. Each cell is one byte saying what is there (floor, wall, ...). Everything the
// renderer draws and everything the game later asks ("can I walk here?") comes from this grid.
// This module is pure (no canvas, no DOM) so it can be unit tested.
//
// Convention (from the generator): every rect INCLUDES its 1-tile wall ring; the floor is the
// rect shrunk by 1 on each side. Doors are wall cells.

import type { Dungeon, Rect } from "../core/types";
import type { FileChamber, RoomInterior } from "../generator/interior";

export enum Tile {
  Void = 0,
  Floor = 1,
  Wall = 2,
  Door = 3,
  Corridor = 4,
  Shelf = 5,
}

export type TileGrid = {
  w: number;
  h: number;
  cells: Uint8Array;
  /** Per cell: index into the room (or chamber) list, or -1 when the cell belongs to no room. */
  roomAt: Int32Array;
};

export function isWalkable(t: Tile): boolean {
  return t === Tile.Floor || t === Tile.Door || t === Tile.Corridor;
}

function newGrid(w: number, h: number): TileGrid {
  return { w, h, cells: new Uint8Array(w * h), roomAt: new Int32Array(w * h).fill(-1) };
}

/** Draws a rect: wall ring + floor inside. Records `roomIndex` on every cell (walls included). */
function stampRoom(g: TileGrid, r: Rect, roomIndex: number): void {
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      const border = x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1;
      const i = y * g.w + x;
      g.cells[i] = border ? Tile.Wall : Tile.Floor;
      g.roomAt[i] = roomIndex;
    }
  }
}

/** Sets one cell, ignoring coordinates outside the grid. */
function setCell(g: TileGrid, x: number, y: number, t: Tile): void {
  if (x >= 0 && y >= 0 && x < g.w && y < g.h) g.cells[y * g.w + x] = t;
}

/** Level 1: the overview map of the whole repo. */
export function rasterizeDungeon(d: Dungeon): TileGrid {
  // Normally d.bounds is enough, but growing to fit every rect/corridor keeps us safe from off-by-one bounds.
  let w = d.bounds.w;
  let h = d.bounds.h;
  for (const r of d.rooms) {
    w = Math.max(w, r.rect.x + r.rect.w);
    h = Math.max(h, r.rect.y + r.rect.h);
  }
  for (const c of d.corridors) {
    for (const [x, y] of c.tiles) {
      w = Math.max(w, x + 1);
      h = Math.max(h, y + 1);
    }
  }
  const g = newGrid(w, h);

  d.rooms.forEach((room, i) => stampRoom(g, room.rect, i));
  // Doors replace wall cells. Two doors of one room may share a tile; setting it twice is harmless.
  for (const room of d.rooms) for (const door of room.doors) setCell(g, door.x, door.y, Tile.Door);
  // Corridors never overlap rects, but only paint over empty space to be safe.
  for (const c of d.corridors) {
    for (const [x, y] of c.tiles) {
      if (g.cells[y * g.w + x] === Tile.Void) g.cells[y * g.w + x] = Tile.Corridor;
    }
  }
  return g;
}

/** Level 2: a room's hall plus one side chamber per file. */
export function rasterizeInterior(i: RoomInterior): TileGrid {
  const g = newGrid(i.size.w, i.size.h);
  stampRoom(g, i.hall, -1);
  i.chambers.forEach((c, n) => {
    stampRoom(g, c.rect, n);
    // Straight vertical passage from the chamber's door to the hall wall.
    const goingDown = c.door.y < i.hall.y; // chamber sits above the hall
    const wallY = goingDown ? i.hall.y : i.hall.y + i.hall.h - 1;
    const step = goingDown ? 1 : -1;
    for (let y = c.door.y + step; y !== wallY; y += step) setCell(g, c.door.x, y, Tile.Corridor);
    setCell(g, c.door.x, c.door.y, Tile.Door);
    setCell(g, c.door.x, wallY, Tile.Door);
  });
  for (const e of i.exits) setCell(g, e.x, e.y, Tile.Door);
  // The shelf holds files that did not get a chamber; it is furniture, so not walkable.
  if (i.shelf.length > 0) setCell(g, i.hall.x + 1, i.hall.y + 1, Tile.Shelf);
  return g;
}

/** Level 3: one file's chamber. Chests, traps and the lectern are entities, not tiles. */
export function rasterizeChamber(c: FileChamber): TileGrid {
  const g = newGrid(c.size.w, c.size.h);
  stampRoom(g, { x: 0, y: 0, w: c.size.w, h: c.size.h }, 0);
  setCell(g, c.door.x, c.door.y, Tile.Door);
  return g;
}
