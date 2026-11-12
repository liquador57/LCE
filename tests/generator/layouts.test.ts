// Layout modes (spec-layouts.md): every layout is a tree drawing whose halls keep 1 tile off
// every wall (except right outside their own doors) and never cross a hall of another parent.
import { describe, expect, it } from "vitest";
import { GENERATOR_VERSION, generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import type { Dungeon, FileTree, Layout, RawEntry } from "../../src/core/types";
import { comparePaths } from "../../src/core/paths";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";
import { checkCorridors, checkCrossings, checkRoomGaps } from "../helpers/invariants";

const local = { kind: "local", name: "fixture" } as const;
const fixtureTree = (): FileTree => normalize(fixtureEntries(), local);
const LAYOUTS: Layout[] = ["procedural", "down", "right"];

/** One folder holding `n` subfolders, each with one file. */
const fanOut = (n: number): FileTree => {
  const entries: RawEntry[] = [];
  for (let i = 0; i < n; i++)
    entries.push({ path: `pkg${String(i).padStart(2, "0")}/a.ts`, kind: "file", size: 1 });
  return normalize(entries, local);
};

/** The 200 random repos every layout is swept over. */
const SWEEP = Array.from({ length: 200 }, (_, i) => ({
  files: 1 + ((i * 397) % 5000),
  treeSeed: `sweep-${i}`,
  seed: `s${i}`,
}));

const clean = (d: Dungeon): string[] => [
  ...checkCorridors(d),
  ...checkCrossings(d),
  ...checkRoomGaps(d, 3),
];

describe.each(LAYOUTS)("layout %s", (layout) => {
  it("is clean on the fixture repo and records its layout and version", () => {
    const d = generate(fixtureTree(), "kestrel-41", { layout });
    expect(clean(d)).toEqual([]);
    expect(d.layout).toBe(layout);
    expect(d.generatorVersion).toBe(GENERATOR_VERSION);
  });

  it("handles a single-folder repo: one room, no corridors", () => {
    const d = generate(normalize([{ path: "a.ts", kind: "file", size: 1 }], local), "s", {
      layout,
    });
    expect(d.rooms).toHaveLength(1);
    expect(d.corridors).toHaveLength(0);
  });

  it("stays clean with 40 subfolders in one folder", () => {
    const d = generate(fanOut(40), "s", { layout });
    expect(d.rooms).toHaveLength(41);
    expect(clean(d)).toEqual([]);
  });

  it("wraps a 40-child family into several rows instead of one long line", () => {
    const d = generate(fanOut(40), "s", { layout });
    const long = Math.max(d.bounds.w, d.bounds.h);
    const short = Math.min(d.bounds.w, d.bounds.h);
    expect(long).toBeLessThan(4 * short);
  });

  it("stays clean when the room cap merges folders", () => {
    const d = generate(makeSyntheticTree(3000, "cap"), "s", { maxRooms: 5, layout });
    expect(d.rooms.length).toBeLessThanOrEqual(5);
    expect(clean(d)).toEqual([]);
  });

  it("is clean on 200 random repos", () => {
    for (const { files, treeSeed, seed } of SWEEP) {
      const d = generate(makeSyntheticTree(files, treeSeed), seed, { layout });
      expect(clean(d), `${treeSeed} (${files} files)`).toEqual([]);
    }
  }, 60_000);
});

describe("direct top-down layout", () => {
  const d = generate(fixtureTree(), "any", { layout: "down" });
  const byId = new Map(d.rooms.map((r) => [r.id, r]));

  it("puts the entrance's children in one row, in name order, below it", () => {
    const kids = d.rooms.filter((r) => r.parent === "/");
    expect(kids.length).toBeGreaterThan(1);
    const top = byId.get("/")?.rect;
    expect(new Set(kids.map((k) => k.rect.y)).size).toBe(1);
    expect(kids[0]?.rect.y).toBeGreaterThan((top?.y ?? 0) + (top?.h ?? 0));
    const leftToRight = [...kids].sort((a, b) => a.rect.x - b.rect.x).map((k) => k.id);
    expect(leftToRight).toEqual([...leftToRight].sort(comparePaths));
  });

  it("centres a parent's door between its first and last child's doors", () => {
    const kids = d.rooms.filter((r) => r.parent === "/");
    const xs = kids.map((k) => (k.doors.find((x) => x.to === "/") as { x: number }).x);
    const door = (byId.get("/")?.doors[0] as { x: number }).x;
    expect(door).toBe((Math.min(...xs) + Math.max(...xs)) >> 1);
  });

  it("ignores the seed", () => {
    const a = generate(fixtureTree(), "one", { layout: "down" });
    const b = generate(fixtureTree(), "two", { layout: "down" });
    expect(JSON.stringify(a.rooms)).toBe(JSON.stringify(b.rooms));
    expect(JSON.stringify(a.corridors)).toBe(JSON.stringify(b.corridors));
  });
});

describe("direct left-to-right layout", () => {
  it("is the top-down layout transposed", () => {
    const down = generate(fixtureTree(), "s", { layout: "down" });
    const right = generate(fixtureTree(), "s", { layout: "right" });
    const downById = new Map(down.rooms.map((r) => [r.id, r]));
    for (const r of right.rooms) {
      const o = downById.get(r.id)?.rect;
      expect(r.rect).toEqual({ x: o?.y, y: o?.x, w: o?.h, h: o?.w });
    }
    expect(right.corridors.map((c) => c.tiles)).toEqual(
      down.corridors.map((c) => c.tiles.map(([x, y]) => [y, x])),
    );
    expect(right.bounds).toEqual({ w: down.bounds.h, h: down.bounds.w });
  });
});

describe("procedural layout", () => {
  it("varies with the seed: branch directions differ between seeds", () => {
    const shapes = new Set<string>();
    for (const seed of ["a", "b", "c", "d", "e"]) {
      const d = generate(fixtureTree(), seed);
      shapes.add(JSON.stringify(d.rooms.map((r) => r.rect)));
    }
    expect(shapes.size).toBe(5);
  });

  it("does not always branch the same way (some child sits beside or above its parent)", () => {
    const d = generate(makeSyntheticTree(2000, "dirs"), "s");
    const byId = new Map(d.rooms.map((r) => [r.id, r]));
    const notBelow = d.rooms.filter((r) => {
      const p = r.parent === undefined ? undefined : byId.get(r.parent);
      return p !== undefined && r.rect.y < p.rect.y + p.rect.h;
    });
    expect(notBelow.length).toBeGreaterThan(0);
  });
});
