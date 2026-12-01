import { describe, expect, it } from "vitest";
import { Tile, type TileGrid } from "../../src/render/raster";
import { floorTile, overheadDistance, pxPerTile, tileInstances } from "../../src/render/scene3d";

/** A 4x2 grid: [Wall, Floor, Door, Void, Corridor, Shelf, Floor, Wall]. */
const grid = (): TileGrid => {
  const cells = Uint8Array.from([
    Tile.Wall,
    Tile.Floor,
    Tile.Door,
    Tile.Void,
    Tile.Corridor,
    Tile.Shelf,
    Tile.Floor,
    Tile.Wall,
  ]);
  return { w: 4, h: 2, cells, roomAt: new Int32Array(8).fill(-1) };
};

const list = (a: Int32Array): number[] => Array.from(a);

describe("tileInstances", () => {
  it("tileInstances lists each kind and skips void", () => {
    const k = tileInstances(grid(), null);
    expect(list(k.wall)).toEqual([0, 7]);
    expect(list(k.floor)).toEqual([1, 6]);
    expect(list(k.door)).toEqual([2]);
    expect(list(k.corridor)).toEqual([4]);
    expect(list(k.shelf)).toEqual([5]);
  });

  it("tileInstances leaves fogged cells out", () => {
    const fog = Uint8Array.from([1, 0, 1, 1, 1, 1, 0, 1]);
    const k = tileInstances(grid(), fog);
    expect(list(k.floor)).toEqual([]);
    expect(list(k.wall)).toEqual([0, 7]);
  });
});

describe("camera maths", () => {
  it("overheadDistance and pxPerTile agree", () => {
    expect(pxPerTile(720, overheadDistance(720 / 16))).toBeCloseTo(16, 6);
  });
});

describe("floorTile", () => {
  it("floorTile straight down", () => {
    expect(floorTile({ x: 3.5, y: 10, z: 2.5 }, { x: 0, y: -1, z: 0 }, 10, 10)).toEqual({
      x: 3,
      y: 2,
    });
  });

  it("floorTile at an angle", () => {
    // Hits the floor at (5, 0, 5).
    expect(floorTile({ x: 0, y: 10, z: 0 }, { x: 1, y: -2, z: 1 }, 10, 10)).toEqual({
      x: 5,
      y: 5,
    });
  });

  it("floorTile misses", () => {
    expect(floorTile({ x: 3.5, y: 10, z: 2.5 }, { x: 0, y: 1, z: 0 }, 10, 10)).toBeNull();
    expect(floorTile({ x: 3.5, y: 10, z: 2.5 }, { x: 0, y: 0, z: 1 }, 10, 10)).toBeNull();
    expect(floorTile({ x: 50, y: 10, z: 50 }, { x: 0, y: -1, z: 0 }, 10, 10)).toBeNull();
  });
});
