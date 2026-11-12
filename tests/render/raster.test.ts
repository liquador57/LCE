import { describe, expect, it } from "vitest";
import { generate } from "../../src/generator/generate";
import { generateFileChamber, generateRoomInterior } from "../../src/generator/interior";
import { normalize } from "../../src/scanner/normalize";
import {
  isWalkable,
  rasterizeChamber,
  rasterizeDungeon,
  rasterizeInterior,
  Tile,
  type TileGrid,
} from "../../src/render/raster";
import type { Dungeon, FileNode, Rect } from "../../src/core/types";
import { fixtureEntries } from "../helpers/fixture";

const dungeon = (): Dungeon =>
  generate(normalize(fixtureEntries(), { kind: "local", name: "fixture" }), "seed-a");

const at = (g: TileGrid, x: number, y: number): Tile => g.cells[y * g.w + x] as Tile;
const center = (r: Rect) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });

/** Flood fill (4-neighbour) over walkable cells; returns the set of reached "x,y" keys. */
function flood(g: TileGrid, sx: number, sy: number): Set<string> {
  const seen = new Set<string>([`${sx},${sy}`]);
  const stack = [[sx, sy] as [number, number]];
  while (stack.length > 0) {
    const [x, y] = stack.pop() as [number, number];
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= g.w || ny >= g.h || seen.has(`${nx},${ny}`)) continue;
      if (!isWalkable(at(g, nx, ny))) continue;
      seen.add(`${nx},${ny}`);
      stack.push([nx, ny]);
    }
  }
  return seen;
}

describe("rasterizeDungeon", () => {
  const d = dungeon();
  const g = rasterizeDungeon(d);
  const doorKeys = new Set(d.rooms.flatMap((r) => r.doors.map((p) => `${p.x},${p.y}`)));

  it("is big enough for the dungeon bounds", () => {
    expect(g.w).toBeGreaterThanOrEqual(d.bounds.w);
    expect(g.h).toBeGreaterThanOrEqual(d.bounds.h);
    expect(g.cells.length).toBe(g.w * g.h);
    expect(g.roomAt.length).toBe(g.w * g.h);
  });

  it("fills room interiors with Floor and borders with Wall except doors", () => {
    for (const [i, r] of d.rooms.entries()) {
      const { x, y, w, h } = r.rect;
      for (let cy = y; cy < y + h; cy++) {
        for (let cx = x; cx < x + w; cx++) {
          const border = cx === x || cy === y || cx === x + w - 1 || cy === y + h - 1;
          const t = at(g, cx, cy);
          if (!border) expect(t).toBe(Tile.Floor);
          else if (doorKeys.has(`${cx},${cy}`)) expect(t).toBe(Tile.Door);
          else expect(t).toBe(Tile.Wall);
          expect(g.roomAt[cy * g.w + cx]).toBe(i);
        }
      }
    }
  });

  it("marks corridor tiles", () => {
    let n = 0;
    for (const c of d.corridors) {
      for (const [x, y] of c.tiles) {
        expect([Tile.Corridor, Tile.Door]).toContain(at(g, x, y));
        n++;
      }
    }
    expect(n).toBeGreaterThan(0);
    expect(d.corridors.some((c) => c.tiles.some(([x, y]) => at(g, x, y) === Tile.Corridor))).toBe(
      true,
    );
  });

  it("leaves void outside rooms and corridors and roomAt -1 there", () => {
    expect(at(g, g.w - 1, g.h - 1)).toBe(Tile.Void);
    expect(g.roomAt[(g.h - 1) * g.w + g.w - 1]).toBe(-1);
  });

  it("lets a walker reach every room center from the entrance", () => {
    const entrance = d.rooms.find((r) => r.kind === "entrance") as Dungeon["rooms"][number];
    const c = center(entrance.rect);
    const reached = flood(g, c.x, c.y);
    for (const r of d.rooms) {
      const rc = center(r.rect);
      expect(reached.has(`${rc.x},${rc.y}`), r.id).toBe(true);
    }
  });
});

describe("isWalkable", () => {
  it("allows floor, door, corridor only", () => {
    expect([Tile.Floor, Tile.Door, Tile.Corridor].every(isWalkable)).toBe(true);
    expect([Tile.Void, Tile.Wall, Tile.Shelf].some(isWalkable)).toBe(false);
  });
});

describe("rasterizeInterior", () => {
  const d = dungeon();
  const room = [...d.rooms].sort(
    (a, b) => b.fileCount - a.fileCount,
  )[0] as Dungeon["rooms"][number];
  const files: FileNode[] = Array.from({ length: 9 }, (_, i) => ({
    path: `f${i}.ts`,
    type: "file",
    size: 100 * (i + 1) * (i + 1),
    ext: "ts",
  }));
  const interior = generateRoomInterior(room, files, ["a/b", "a/c"], "seed-a");
  const g = rasterizeInterior(interior);

  it("reaches every chamber center and exit from the hall center", () => {
    const hc = center(interior.hall);
    const reached = flood(g, hc.x, hc.y);
    for (const c of interior.chambers) {
      const cc = center(c.rect);
      expect(reached.has(`${cc.x},${cc.y}`), c.path).toBe(true);
      expect(at(g, c.door.x, c.door.y)).toBe(Tile.Door);
    }
    for (const e of interior.exits) {
      expect(at(g, e.x, e.y)).toBe(Tile.Door);
      expect(reached.has(`${e.x},${e.y}`)).toBe(true);
    }
  });

  it("indexes chamber cells by chamber and leaves the hall at -1", () => {
    const c0 = interior.chambers[0] as (typeof interior.chambers)[number];
    const cc = center(c0.rect);
    expect(g.roomAt[cc.y * g.w + cc.x]).toBe(0);
    const hc = center(interior.hall);
    expect(g.roomAt[hc.y * g.w + hc.x]).toBe(-1);
  });

  it("puts a non-walkable shelf in the hall when files overflow", () => {
    const many: FileNode[] = Array.from({ length: 50 }, (_, i) => ({
      path: `g${String(i).padStart(2, "0")}.ts`,
      type: "file",
      size: 10 + i,
      ext: "ts",
    }));
    const withShelf = generateRoomInterior(room, many, [], "seed-a");
    const big = rasterizeInterior(withShelf);
    expect(at(big, withShelf.hall.x + 1, withShelf.hall.y + 1)).toBe(Tile.Shelf);
    expect(at(g, interior.hall.x + 1, interior.hall.y + 1)).toBe(Tile.Floor);
  });
});

describe("rasterizeChamber", () => {
  it("is a walled room with a single door and walkable floor from the door", () => {
    const c = generateFileChamber("a.ts", 400, [], [], "seed-a");
    const g = rasterizeChamber(c);
    expect(g.w).toBe(c.size.w);
    expect(g.h).toBe(c.size.h);
    expect(at(g, c.door.x, c.door.y)).toBe(Tile.Door);
    expect(at(g, 0, 0)).toBe(Tile.Wall);
    expect(at(g, c.lectern.x, c.lectern.y)).toBe(Tile.Floor);
    const reached = flood(g, c.door.x, c.door.y);
    expect(reached.size).toBe(1 + (c.size.w - 2) * (c.size.h - 2));
  });
});
