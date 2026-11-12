import { describe, expect, test } from "vitest";
import { minimapLayout, minimapPixels, minimapTileAt } from "../../src/render/minimap";
import { Tile, type TileGrid } from "../../src/render/raster";

function grid(w: number, h: number, fill: Tile = Tile.Floor): TileGrid {
  return { w, h, cells: new Uint8Array(w * h).fill(fill), roomAt: new Int32Array(w * h).fill(-1) };
}

describe("minimapLayout", () => {
  test("small grids are magnified up to 3 px per tile and centered", () => {
    expect(minimapLayout(10, 10, 180)).toEqual({ scale: 3, ox: 75, oy: 75 });
  });
  test("mid-size grids use a whole number of pixels per tile", () => {
    expect(minimapLayout(70, 40, 180)).toEqual({ scale: 2, ox: 20, oy: 50 });
  });
  test("huge grids shrink below 1 px per tile to fit", () => {
    const l = minimapLayout(720, 360, 180);
    expect(l.scale).toBeCloseTo(0.25);
    expect(l.ox).toBe(0);
    expect(l.oy).toBe(45);
  });
  test("an empty grid does not divide by zero", () => {
    expect(minimapLayout(0, 0, 180).scale).toBe(1);
  });
});

describe("minimapTileAt", () => {
  test("maps a minimap pixel back to a tile and rejects pixels outside the map", () => {
    const l = minimapLayout(10, 10, 180);
    expect(minimapTileAt(l, 10, 10, 75 + 3 * 4 + 1, 75 + 3 * 2)).toEqual({ x: 4, y: 2 });
    expect(minimapTileAt(l, 10, 10, 0, 0)).toBeNull();
  });
});

describe("minimapPixels", () => {
  test("paints floor cells and leaves the margin transparent", () => {
    const g = grid(2, 2);
    const l = minimapLayout(2, 2, 18); // scale 3 (capped), offset 6
    const px = minimapPixels(g, l, 18);
    const at = (x: number, y: number): number[] =>
      Array.from(px.slice((y * 18 + x) * 4, (y * 18 + x) * 4 + 4));
    expect(at(0, 0)[3]).toBe(0);
    const inside = at(7, 7);
    expect(inside[3]).toBe(255);
    expect(inside.slice(0, 3)).not.toEqual([0, 0, 0]);
  });
  test("void cells stay transparent, walls differ from floors", () => {
    const g = grid(2, 1, Tile.Void);
    g.cells[1] = Tile.Wall;
    const l = minimapLayout(2, 1, 6); // scale 3, offsets (0, 1.5 -> 1)
    const px = minimapPixels(g, l, 6);
    const a = (x: number, y: number): number => px[(y * 6 + x) * 4 + 3] as number;
    expect(a(1, 1)).toBe(0); // void tile
    expect(a(4, 1)).toBe(255); // wall tile
  });
  test("fogged cells are not painted", () => {
    const g = grid(2, 1);
    const fog = new Uint8Array([1, 0]);
    const px = minimapPixels(g, minimapLayout(2, 1, 6), 6, fog);
    expect(px[(1 * 6 + 1) * 4 + 3]).toBe(255);
    expect(px[(1 * 6 + 4) * 4 + 3]).toBe(0);
  });
});
