import { describe, expect, it } from "vitest";
import { generateFileChamber, generateRoomInterior } from "../../src/generator/interior";
import { generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import type { FileNode, Rect, Room } from "../../src/core/types";
import type { OutlineSymbol } from "../../src/outline/outline";
import { comparePaths } from "../../src/core/paths";
import { fixtureEntries } from "../helpers/fixture";
import { renderDungeonAscii } from "../helpers/ascii";
import { bestOfMs } from "../helpers/timing";
import { checkInterior } from "../helpers/invariants";

const room = (over: Partial<Room> = {}): Room => ({
  id: "src",
  folders: ["src"],
  kind: "room",
  rect: { x: 0, y: 0, w: 9, h: 9 },
  parent: "",
  doors: [],
  fileCount: 0,
  bytes: 0,
  ...over,
});
const file = (path: string, size: number): FileNode => ({ path, type: "file", size, ext: "ts" });
const manyFiles = (n: number): FileNode[] =>
  Array.from({ length: n }, (_, i) => file(`src/f${i}.ts`, (i * 7919) % 50000));

// 1-tile gap required: rects must not even touch.
const overlaps = (a: Rect, b: Rect): boolean =>
  a.x - 1 < b.x + b.w && b.x < a.x + a.w + 1 && a.y - 1 < b.y + b.h && b.y < a.y + a.h + 1;
const within = (r: Rect, w: number, h: number): boolean =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;

describe("generateRoomInterior", () => {
  it("is deterministic", () => {
    const files = manyFiles(60);
    const a = generateRoomInterior(room(), files, ["a", "b"], "s");
    const b = generateRoomInterior(room(), files, ["a", "b"], "s");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("caps at 48 chambers (largest first) and shelves the rest in path order", () => {
    const files = manyFiles(10_000);
    const r = generateRoomInterior(room(), files, [], "s");
    const ms = bestOfMs(() => void generateRoomInterior(room(), files, [], "s"));
    expect(r.chambers).toHaveLength(48);
    expect(r.shelf).toHaveLength(9_952);
    // Spec target is 20 ms for a 10,000-file room; allow 4x headroom for slow/busy machines.
    expect(ms).toBeLessThan(80);
    expect([...r.shelf].sort(comparePaths)).toEqual(r.shelf);
    const biggest = Math.max(...files.map((f) => f.size));
    const first = files.find((f) => f.size === biggest) as FileNode;
    expect(r.chambers.map((c) => c.path)).toContain(first.path);
  });

  it("keeps chambers clear of the hall and each other, inside size, doors on walls", () => {
    for (const n of [0, 1, 2, 7, 48, 200]) {
      const r = generateRoomInterior(room(), manyFiles(n), ["x", "y", "z"], "s");
      expect(within(r.hall, r.size.w, r.size.h)).toBe(true);
      for (const c of r.chambers) {
        expect(within(c.rect, r.size.w, r.size.h)).toBe(true);
        expect(overlaps(c.rect, r.hall)).toBe(false);
        const { x, y, w, h } = c.rect;
        const onX = c.door.x > x && c.door.x < x + w - 1;
        const onY = c.door.y > y && c.door.y < y + h - 1;
        const wallH = (c.door.y === y || c.door.y === y + h - 1) && onX;
        const wallV = (c.door.x === x || c.door.x === x + w - 1) && onY;
        expect(wallH || wallV).toBe(true);
      }
      for (let i = 0; i < r.chambers.length; i++) {
        for (let j = i + 1; j < r.chambers.length; j++) {
          const a = r.chambers[i] as { rect: Rect };
          const b = r.chambers[j] as { rect: Rect };
          expect(overlaps(a.rect, b.rect)).toBe(false);
        }
      }
    }
  });

  it("the passage from each door to the hall is a straight run of at most 2 cells", () => {
    const r = generateRoomInterior(room(), manyFiles(30), [], "s");
    for (const c of r.chambers) {
      const up = c.door.y === c.rect.y;
      // A door on the chamber's top wall faces a hall below it, and vice versa.
      const hallWallY = up ? r.hall.y + r.hall.h - 1 : r.hall.y;
      expect(Math.abs(hallWallY - c.door.y)).toBeLessThanOrEqual(2);
      expect(c.door.x).toBeGreaterThan(r.hall.x);
      expect(c.door.x).toBeLessThan(r.hall.x + r.hall.w - 1);
    }
  });

  it("empty file list gives a hall only; chamber side scales with size", () => {
    const r = generateRoomInterior(room(), [], [], "s");
    expect(r.chambers).toEqual([]);
    expect(r.shelf).toEqual([]);
    const s = generateRoomInterior(room(), [file("a", 0), file("b", 1024 * 1024)], [], "s");
    const side = (p: string): number =>
      (s.chambers.find((c) => c.path === p) as { rect: Rect }).rect.w;
    expect(side("a")).toBe(3);
    expect(side("b")).toBe(7);
  });

  it("exits: one up exit on the left wall, children on the right wall in sorted order", () => {
    const r = generateRoomInterior(room({ parent: "root" }), manyFiles(3), ["c", "a", "b"], "s");
    const up = r.exits.filter((e) => e.up);
    expect(up).toHaveLength(1);
    expect(up[0]?.roomId).toBe("root");
    expect(up[0]?.x).toBe(r.hall.x);
    const down = r.exits.filter((e) => !e.up);
    expect(down.map((e) => e.roomId)).toEqual(["a", "b", "c"]);
    for (const e of down) {
      expect(e.x).toBe(r.hall.x + r.hall.w - 1);
      expect(e.y).toBeGreaterThan(r.hall.y);
      expect(e.y).toBeLessThan(r.hall.y + r.hall.h - 1);
    }
    expect(new Set(down.map((e) => e.y)).size).toBe(3);
  });

  it("grows the hall when there are many child rooms", () => {
    const kids = Array.from({ length: 20 }, (_, i) => `k${String(i).padStart(2, "0")}`);
    const r = generateRoomInterior(room(), [], kids, "s");
    for (const e of r.exits.filter((x) => !x.up)) {
      expect(e.y).toBeGreaterThan(r.hall.y);
      expect(e.y).toBeLessThan(r.hall.y + r.hall.h - 1);
    }
  });
});

describe("generateFileChamber", () => {
  const syms: OutlineSymbol[] = Array.from({ length: 12 }, (_, i) => ({
    kind: "function",
    name: `fn${i}`,
    line: 3 + i * 5,
  }));
  const todos = [
    { line: 4, tag: "TODO" as const },
    { line: 9, tag: "FIXME" as const },
    { line: 40, tag: "HACK" as const },
  ];

  it("is deterministic", () => {
    const a = generateFileChamber("a.ts", 300, syms, todos, "s");
    const b = generateFileChamber("a.ts", 300, syms, todos, "s");
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("puts everything on distinct floor cells, chests in walk (line) order", () => {
    const c = generateFileChamber("a.ts", 300, syms, todos, "s");
    const f = c.size.w - 2;
    const all = [...c.chests, ...c.traps, c.lectern];
    const cells = all.map((e) => `${e.x},${e.y}`);
    expect(new Set(cells).size).toBe(cells.length);
    for (const e of all) {
      expect(e.x).toBeGreaterThanOrEqual(1);
      expect(e.x).toBeLessThanOrEqual(f);
      expect(e.y).toBeGreaterThanOrEqual(1);
      expect(e.y).toBeLessThanOrEqual(f);
    }
    expect(c.chests.map((x) => x.line)).toEqual(syms.map((s) => s.line));
    // The walk starts at the top-left floor cell and goes clockwise along the top.
    expect(c.chests[0]).toMatchObject({ x: 1, y: 1 });
    expect(c.chests[1]).toMatchObject({ x: 2, y: 1 });
    expect(c.door).toEqual({ x: Math.floor((f + 2) / 2), y: f + 1 });
    expect(c.lectern).toEqual({ x: c.door.x, y: f });
  });

  it("no symbols gives no chests; traps never exceed free cells", () => {
    expect(generateFileChamber("a.ts", 10, [], [], "s").chests).toEqual([]);
    const many = Array.from({ length: 500 }, (_, i) => ({ line: i + 1, tag: "TODO" as const }));
    const c = generateFileChamber("a.ts", 0, [], many, "s");
    const floor = (c.size.w - 2) ** 2;
    expect(c.traps.length).toBe(floor - 1); // every floor cell but the lectern
    expect(c.traps[0]?.line).toBe(1);
  });

  it("drops symbols that do not fit and grows with line count", () => {
    const big = Array.from({ length: 100 }, (_, i) => ({
      kind: "function" as const,
      name: "f",
      line: i + 1,
    }));
    const c = generateFileChamber("a.ts", 0, big, [], "s");
    expect(c.size.w).toBe(7);
    expect(c.chests).toHaveLength(24); // 5x5 floor minus the lectern
    expect(generateFileChamber("a.ts", 100_000, [], [], "s").size.w).toBe(23);
  });
});

describe("interiors in each layout (spec-layouts.md section 6)", () => {
  const syms: OutlineSymbol[] = Array.from({ length: 30 }, (_, i) => ({
    kind: "function",
    name: `fn${i}`,
    line: 200 - i * 6, // given out of order on purpose
  }));
  const todos = [
    { line: 50, tag: "TODO" as const },
    { line: 7, tag: "FIXME" as const },
  ];

  it("every fixture room interior is clean in every layout", () => {
    const tree = normalize(fixtureEntries(), { kind: "local", name: "fixture" });
    for (const layout of ["procedural", "down", "right"] as const) {
      const d = generate(tree, "s", { layout });
      for (const r of d.rooms) {
        const files = tree.nodes.filter(
          (n) => n.type === "file" && r.folders.includes(n.path.split("/").slice(0, -1).join("/")),
        );
        const kids = d.rooms.filter((k) => k.parent === r.id).map((k) => k.id);
        expect(checkInterior(generateRoomInterior(r, files, kids, "s", layout)), r.id).toEqual([]);
      }
    }
  });

  it("direct: chambers go in path order, alternating top and bottom, whatever the seed", () => {
    const files = manyFiles(12);
    const a = generateRoomInterior(room(), files, [], "one", "down");
    const b = generateRoomInterior(room(), files, [], "two", "down");
    expect(a).toEqual(b);
    const paths = a.chambers.map((c) => c.path);
    expect(paths).toEqual([...paths].sort(comparePaths));
    a.chambers.forEach((c, i) => {
      const onTop = c.rect.y < a.hall.y;
      expect(onTop, c.path).toBe(i % 2 === 0);
    });
    expect(checkInterior(a)).toEqual([]);
  });

  it("procedural interiors are unchanged by the layout argument", () => {
    const files = manyFiles(12);
    expect(generateRoomInterior(room(), files, ["x"], "s", "procedural")).toEqual(
      generateRoomInterior(room(), files, ["x"], "s"),
    );
    expect(generateFileChamber("a.ts", 400, syms, todos, "s", "procedural")).toEqual(
      generateFileChamber("a.ts", 400, syms, todos, "s"),
    );
  });

  it("direct file chamber: chests in source order along rows, traps after, no seed", () => {
    const a = generateFileChamber("a.ts", 400, syms, todos, "one", "down");
    const b = generateFileChamber("a.ts", 400, syms, todos, "two", "right");
    expect(a).toEqual(b);
    expect(a.chests).toHaveLength(syms.length);
    // Reading order (row by row, left to right within a row) follows the source lines.
    const lines = a.chests.map((c) => c.line);
    expect(lines).toEqual([...lines].sort((x, y) => x - y));
    for (let i = 1; i < a.chests.length; i++) {
      const p = a.chests[i - 1] as { x: number; y: number };
      const c = a.chests[i] as { x: number; y: number };
      if (p.y === c.y) expect(c.x).toBeGreaterThan(p.x);
    }
    // The first chest row is the middle row of the floor.
    const f = a.size.w - 2;
    expect(a.chests[0]?.y).toBe((f + 1) >> 1);
    // Traps in line order, after the last chest in the same reading order.
    expect(a.traps.map((t) => t.line)).toEqual([7, 50]);
    // Everything on distinct floor cells, never on the lectern.
    const cells = [...a.chests, ...a.traps, a.lectern].map((c) => `${c.x},${c.y}`);
    expect(new Set(cells).size).toBe(cells.length);
  });
});

describe("Checkpoint M2: fixture dungeon", () => {
  it("renders an ASCII map", () => {
    const tree = normalize(fixtureEntries(), { kind: "local", name: "fixture" });
    const d = generate(tree, "demo");
    const art = renderDungeonAscii(d);
    expect(art.split("\n").length).toBe(d.bounds.h);
    console.log("\n" + art);
  });
});
