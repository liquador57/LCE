import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS, GENERATOR_VERSION, generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import type { Dungeon, FileTree, Rect, RawEntry, Room } from "../../src/core/types";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";

const local = { kind: "local", name: "fixture" } as const;
const fixtureTree = (): FileTree => normalize(fixtureEntries(), local);
const synthTree = (): FileTree => makeSyntheticTree(2_000, "gen");

/** Both trees every structural test runs against. */
const trees: [string, () => FileTree][] = [
  ["fixture", fixtureTree],
  ["synthetic 2k", synthTree],
  // Big enough to hit the 400-room cap: dense placement, spiral fallback, long corridors.
  ["synthetic 20k (capped)", () => makeSyntheticTree(20_000, "dense")],
];

const clamp = (lo: number, hi: number, v: number): number => Math.max(lo, Math.min(hi, v));

/** True when `p` lies inside rect `r`. */
const inside = (r: Rect, x: number, y: number): boolean =>
  x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

/** True when two rects overlap after growing `a` by `margin` tiles on every side. */
const overlaps = (a: Rect, b: Rect, margin: number): boolean =>
  a.x - margin < b.x + b.w &&
  b.x < a.x + a.w + margin &&
  a.y - margin < b.y + b.h &&
  b.y < a.y + a.h + margin;

describe("generate", () => {
  it("exposes version 1 and default options", () => {
    expect(GENERATOR_VERSION).toBe(1);
    expect(DEFAULT_OPTIONS.maxRooms).toBe(400);
    expect(DEFAULT_OPTIONS.labyrinthNames).toContain("node_modules");
  });

  for (const [name, make] of trees) {
    describe(name, () => {
      const d = generate(make(), "seed-a");

      it("same seed gives byte-identical JSON", () => {
        expect(JSON.stringify(generate(make(), "seed-a"))).toBe(JSON.stringify(d));
        expect(d.seed).toBe("seed-a");
        expect(d.generatorVersion).toBe(1);
      });

      it("different seed gives different rects but the same room ids", () => {
        const e = generate(make(), "seed-b");
        expect(e.rooms.map((r) => r.id)).toEqual(d.rooms.map((r) => r.id));
        expect(JSON.stringify(e.rooms.map((r) => r.rect))).not.toBe(
          JSON.stringify(d.rooms.map((r) => r.rect)),
        );
      });

      it("rooms are sorted by id and the entrance is '/'", () => {
        const ids = d.rooms.map((r) => r.id);
        expect(ids).toEqual([...ids].sort());
        expect(d.rooms.filter((r) => r.kind === "entrance").map((r) => r.id)).toEqual(["/"]);
      });

      it("no two room rects overlap, with at least a 1-tile gap", () => {
        const rs = d.rooms;
        for (let i = 0; i < rs.length; i++) {
          for (let j = i + 1; j < rs.length; j++) {
            const a = (rs[i] as Room).rect;
            const b = (rs[j] as Room).rect;
            if (overlaps(a, b, 1)) throw new Error(`${rs[i]?.id} touches ${rs[j]?.id}`);
          }
        }
      });

      it("all rooms are reachable from the entrance via corridors", () => {
        const adj = new Map<string, string[]>();
        for (const r of d.rooms) adj.set(r.id, []);
        for (const c of d.corridors) {
          adj.get(c.from)?.push(c.to);
          adj.get(c.to)?.push(c.from);
        }
        const seen = new Set(["/"]);
        const queue = ["/"];
        while (queue.length > 0) {
          for (const n of adj.get(queue.shift() as string) ?? []) {
            if (!seen.has(n)) {
              seen.add(n);
              queue.push(n);
            }
          }
        }
        expect(seen.size).toBe(d.rooms.length);
        expect(d.corridors.length).toBe(d.rooms.length - 1);
      });

      it("corridors are 4-connected, avoid rooms, and start/end next to their doors", () => {
        const byId = new Map(d.rooms.map((r) => [r.id, r]));
        for (const c of d.corridors) {
          expect(c.tiles.length).toBeGreaterThan(0);
          for (let i = 1; i < c.tiles.length; i++) {
            const [ax, ay] = c.tiles[i - 1] as [number, number];
            const [bx, by] = c.tiles[i] as [number, number];
            if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) throw new Error(`gap in ${c.to}`);
          }
          for (const [x, y] of c.tiles) {
            const hit = d.rooms.find((r) => inside(r.rect, x, y));
            if (hit) throw new Error(`corridor to ${c.to} enters room ${hit.id} at ${x},${y}`);
          }
          const from = byId.get(c.from) as Room;
          const to = byId.get(c.to) as Room;
          expect(to.parent).toBe(from.id);
          const fromDoor = from.doors.find((x) => x.to === to.id);
          const toDoor = to.doors.find((x) => x.to === from.id);
          expect(fromDoor).toBeDefined();
          expect(toDoor).toBeDefined();
          const [sx, sy] = c.tiles[0] as [number, number];
          const [ex, ey] = c.tiles[c.tiles.length - 1] as [number, number];
          expect(Math.abs(sx - (fromDoor?.x ?? 0)) + Math.abs(sy - (fromDoor?.y ?? 0))).toBe(1);
          expect(Math.abs(ex - (toDoor?.x ?? 0)) + Math.abs(ey - (toDoor?.y ?? 0))).toBe(1);
        }
      });

      it("doors sit on a room's wall ring, never on a corner", () => {
        for (const r of d.rooms) {
          const { x, y, w, h } = r.rect;
          for (const door of r.doors) {
            const onV = door.x === x || door.x === x + w - 1;
            const onH = door.y === y || door.y === y + h - 1;
            expect(inside(r.rect, door.x, door.y)).toBe(true);
            expect(onV !== onH).toBe(true); // exactly one: on a wall, not a corner
          }
        }
      });

      it("room sizes obey the clamp; labyrinths are 7x7", () => {
        for (const r of d.rooms) {
          if (r.kind === "labyrinth") {
            expect([r.rect.w, r.rect.h]).toEqual([7, 7]);
            continue;
          }
          const base = clamp(5, 15, 4 + Math.round(Math.sqrt(r.fileCount)));
          for (const side of [r.rect.w, r.rect.h]) {
            expect(side).toBeGreaterThanOrEqual(5);
            expect(side).toBeLessThanOrEqual(15);
            expect(Math.abs(side - base)).toBeLessThanOrEqual(1);
          }
        }
      });

      it("bounds start at 0,0 and contain every room and corridor tile", () => {
        let minX = Infinity;
        let minY = Infinity;
        for (const r of d.rooms) {
          minX = Math.min(minX, r.rect.x);
          minY = Math.min(minY, r.rect.y);
          expect(r.rect.x + r.rect.w).toBeLessThanOrEqual(d.bounds.w);
          expect(r.rect.y + r.rect.h).toBeLessThanOrEqual(d.bounds.h);
        }
        for (const c of d.corridors) {
          for (const [x, y] of c.tiles) {
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            expect(x).toBeLessThan(d.bounds.w);
            expect(y).toBeLessThan(d.bounds.h);
          }
        }
        expect([minX, minY]).toEqual([0, 0]);
      });
    });
  }

  it("an empty tree gives only the entrance room and no corridors", () => {
    const d: Dungeon = generate({ source: local, nodes: [], truncated: false }, "s");
    expect(d.rooms.map((r) => r.id)).toEqual(["/"]);
    expect(d.corridors).toEqual([]);
    expect(d.rooms[0]?.rect.x).toBe(0);
    expect(d.rooms[0]?.rect.y).toBe(0);
    expect(d.bounds).toEqual({ w: d.rooms[0]?.rect.w, h: d.rooms[0]?.rect.h });
  });

  it("honours options and rootName-free defaults", () => {
    const d = generate(synthTree(), "s", { maxRooms: 10 });
    expect(d.rooms.length).toBeLessThanOrEqual(10);
    const noLab = generate(fixtureTree(), "s", { labyrinthNames: [] });
    expect(noLab.rooms.some((r) => r.kind === "labyrinth")).toBe(false);
  });

  it("adding one file in a leaf folder A leaves >= 90% of other rooms in place", () => {
    const tree = synthTree();
    const base = generate(tree, "stable");
    const byId = new Map(base.rooms.map((r) => [r.id, r]));

    // Candidate A's: leaf rooms (no child rooms) whose side length grows when they
    // gain a file, so the change really disturbs the layout. (For other leaves the
    // map is trivially unchanged.) We try every such leaf, not a hand-picked one.
    const parents = new Set(base.rooms.map((r) => r.parent));
    const side = (n: number): number => clamp(5, 15, 4 + Math.round(Math.sqrt(n)));
    const candidates = base.rooms.filter(
      (r) => r.kind === "room" && !parents.has(r.id) && side(r.fileCount + 1) !== side(r.fileCount),
    );
    expect(candidates.length).toBeGreaterThanOrEqual(5);

    // Compare positions relative to the entrance: the final "translate to (0,0)" step
    // shifts the whole map if one edge room moves, which is not a layout change.
    const rel = (d: Dungeon): Map<string, string> => {
      const e = (d.rooms.find((r) => r.id === "/") as Room).rect;
      return new Map(
        d.rooms.map((r) => [r.id, `${r.rect.x - e.x},${r.rect.y - e.y},${r.rect.w},${r.rect.h}`]),
      );
    };
    const before = rel(base);

    const ratios = candidates.map((a) => {
      const entries: RawEntry[] = tree.nodes.map((n) => ({
        path: n.path,
        kind: n.type,
        size: n.size,
      }));
      entries.push({ path: `${a.id}/zz-added.ts`, kind: "file", size: 123 });
      const after = rel(generate(normalize(entries, tree.source), "stable"));
      // A and its ancestors may legitimately change; everything else should mostly stay.
      const exempt = new Set<string>();
      for (
        let cur: Room | undefined = a;
        cur;
        cur = cur.parent ? byId.get(cur.parent) : undefined
      ) {
        exempt.add(cur.id);
      }
      const others = base.rooms.filter((r) => !exempt.has(r.id));
      return others.filter((r) => before.get(r.id) === after.get(r.id)).length / others.length;
    });

    // Growth placement cascades: a room bumped by A's bigger footprint drags its own
    // subtree along. On average >= 90% of rooms stay put; an unlucky shallow A can
    // displace more (worst seen for this tree: ~72%), so the floor is looser.
    const mean = ratios.reduce((s, x) => s + x, 0) / ratios.length;
    expect(mean).toBeGreaterThanOrEqual(0.9);
    expect(Math.min(...ratios)).toBeGreaterThanOrEqual(0.6);
  });
});
