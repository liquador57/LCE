// Pure maths for the 3D view: which cells become which kind of block, how far the camera sits
// to show a given number of tiles, and which floor tile a picking ray lands on.
//
// World axes: tile (x, y) maps to world (x, 0, y); the floor is the plane y = 0 and up is +y.
// This module imports no three.js, so it can be unit tested in node.

import { Tile, type TileGrid } from "./raster";

export type TileKind3D = "floor" | "corridor" | "wall" | "door" | "shelf";

export type Vec3 = { x: number; y: number; z: number };

/** Vertical field of view of the 3D camera, in degrees. */
export const FOV_DEG = 45;

/** Below this many screen pixels per tile, labels are hidden. */
export const LABEL_MIN_PX_PER_TILE = 12;

const KIND_OF: Partial<Record<Tile, TileKind3D>> = {
  [Tile.Floor]: "floor",
  [Tile.Corridor]: "corridor",
  [Tile.Wall]: "wall",
  [Tile.Door]: "door",
  [Tile.Shelf]: "shelf",
};

/**
 * Cell indices (y * w + x) per kind, in ascending order. Void cells are never listed; when `fog`
 * is given, cells with fog[i] === 0 (not yet seen) are left out.
 */
export function tileInstances(
  grid: TileGrid,
  fog: Uint8Array | null,
): Record<TileKind3D, Int32Array> {
  const buckets: Record<TileKind3D, number[]> = {
    floor: [],
    corridor: [],
    wall: [],
    door: [],
    shelf: [],
  };
  for (let i = 0; i < grid.cells.length; i++) {
    if (fog !== null && fog[i] === 0) continue;
    const kind = KIND_OF[grid.cells[i] as Tile];
    if (kind !== undefined) buckets[kind].push(i);
  }
  return {
    floor: Int32Array.from(buckets.floor),
    corridor: Int32Array.from(buckets.corridor),
    wall: Int32Array.from(buckets.wall),
    door: Int32Array.from(buckets.door),
    shelf: Int32Array.from(buckets.shelf),
  };
}

const halfFovTan = (fovDeg: number): number => Math.tan((fovDeg * Math.PI) / 180 / 2);

/** Camera height that shows `tilesTall` tiles from top to bottom when looking straight down. */
export function overheadDistance(tilesTall: number, fovDeg: number = FOV_DEG): number {
  return tilesTall / 2 / halfFovTan(fovDeg);
}

/** Screen pixels one tile covers at `distance` from the camera, in a view `viewH` pixels tall. */
export function pxPerTile(viewH: number, distance: number, fovDeg: number = FOV_DEG): number {
  return viewH / (2 * distance * halfFovTan(fovDeg));
}

/**
 * The tile where a ray from `origin` along `dir` meets the floor (plane y = 0), or null when the
 * ray does not point down or lands outside a `w` x `h` grid.
 */
export function floorTile(
  origin: Vec3,
  dir: Vec3,
  w: number,
  h: number,
): { x: number; y: number } | null {
  if (dir.y >= 0) return null;
  const t = -origin.y / dir.y;
  const x = Math.floor(origin.x + t * dir.x);
  const y = Math.floor(origin.z + t * dir.z);
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  return { x, y };
}
