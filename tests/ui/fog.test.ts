import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { Dungeon, Room } from "../../src/core/types";
import { rasterizeDungeon } from "../../src/render/raster";
import { Explored, explorationKey, filterByExplored, revealMask } from "../../src/ui/fog";

/** A Storage stand-in backed by a Map; `fail` makes every call throw (private mode, quota, blocked). */
function fakeStorage(fail = false): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const boom = (): never => {
    throw new Error("storage unavailable");
  };
  return {
    data,
    get length() {
      return fail ? boom() : data.size;
    },
    clear: () => (fail ? boom() : data.clear()),
    getItem: (k: string) => (fail ? boom() : (data.get(k) ?? null)),
    key: () => null,
    removeItem: (k: string) => (fail ? boom() : void data.delete(k)),
    setItem: (k: string, v: string) => (fail ? boom() : void data.set(k, v)),
  };
}

const room = (id: string, x: number, y: number, w = 7, h = 7): Room => ({
  id,
  folders: [id],
  kind: "room",
  rect: { x, y, w, h },
  doors: [],
  fileCount: 1,
  bytes: 1,
});

// Three rooms in a row: a (x 0..6), b (x 30..36) joined to a by a corridor, c (x 60..66) joined to b.
const dungeon: Dungeon = {
  generatorVersion: 1,
  seed: "s",
  layout: "procedural",
  rooms: [room("a", 0, 0), room("b", 30, 0), room("c", 60, 0)],
  corridors: [
    {
      from: "a",
      to: "b",
      tiles: [
        [10, 3],
        [11, 3],
        [12, 3],
      ],
    },
    {
      from: "b",
      to: "c",
      tiles: [
        [40, 3],
        [41, 3],
      ],
    },
  ],
  bounds: { w: 70, h: 10 },
};
const grid = rasterizeDungeon(dungeon);
const at = (m: Uint8Array, x: number, y: number): number => m[y * grid.w + x] as number;
const far = { x: 50, y: 9 }; // not within 6 of any room or corridor tile

describe("explorationKey", () => {
  test("github sources use owner/repo@sha", () => {
    expect(explorationKey({ kind: "github", owner: "o", repo: "r", sha: "abc" }, "ember-1")).toBe(
      "lce:explored:gh:o/r@abc:ember-1",
    );
  });
  test("local sources use the folder name", () => {
    expect(explorationKey({ kind: "local", name: "sample-repo" }, "s")).toBe(
      "lce:explored:local:sample-repo:s",
    );
  });
});

describe("Explored", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("add / has / size", () => {
    const e = new Explored("k", null);
    expect(e.has("a")).toBe(false);
    expect(e.add("a")).toBe(true);
    expect(e.add("a")).toBe(false); // already known
    expect(e.has("a")).toBe(true);
    expect(e.size).toBe(1);
  });

  test("percent counts only ids that are current rooms, and rounds", () => {
    const e = new Explored("k", null);
    const known = (id: string): boolean => ["a", "b", "c"].includes(id);
    e.add("a");
    e.add("old-layout-room"); // from another generator layout: ignored
    expect(e.percent(3, known)).toBe(33);
    e.add("b");
    expect(e.percent(3, known)).toBe(67);
    expect(e.percent(0)).toBe(0);
    expect(new Explored("k2", null).percent(5)).toBe(0);
  });

  test("persists as a JSON array and round-trips", () => {
    const store = fakeStorage();
    const e = new Explored("k", store);
    e.add("a");
    e.add("b");
    e.flush();
    expect(JSON.parse(store.data.get("k") as string)).toEqual(["a", "b"]);
    const again = new Explored("k", store);
    expect(again.has("a") && again.has("b")).toBe(true);
    expect(again.size).toBe(2);
  });

  test("writes are debounced: many adds, one write per 500 ms", () => {
    const store = fakeStorage();
    const spy = vi.spyOn(store, "setItem");
    const e = new Explored("k", store);
    e.add("a");
    e.add("b");
    e.add("c");
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(499);
    expect(spy).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(1);
    e.flush(); // nothing new to write
    expect(spy).toHaveBeenCalledTimes(1);
  });

  test("a throwing storage still works in memory", () => {
    const e = new Explored("k", fakeStorage(true));
    expect(e.add("a")).toBe(true);
    expect(e.has("a")).toBe(true);
    expect(() => {
      e.flush();
      vi.advanceTimersByTime(1000);
      e.reset();
    }).not.toThrow();
    expect(e.size).toBe(0);
  });

  test("bad JSON or a wrong shape starts fresh; non-string items are dropped", () => {
    for (const bad of ["{not json", '{"a":1}', "42"]) {
      const store = fakeStorage();
      store.data.set("k", bad);
      expect(new Explored("k", store).size).toBe(0);
    }
    const store = fakeStorage();
    store.data.set("k", '[1,2,"ok"]');
    const e = new Explored("k", store);
    expect(e.size).toBe(1);
    expect(e.has("ok")).toBe(true);
  });

  test("reset clears memory and storage and bumps the revision", () => {
    const store = fakeStorage();
    const e = new Explored("k", store);
    e.add("a");
    e.flush();
    const rev = e.revision;
    e.reset();
    expect(e.size).toBe(0);
    expect(store.data.has("k")).toBe(false);
    expect(e.revision).toBeGreaterThan(rev);
    vi.advanceTimersByTime(1000); // no stale pending write brings it back
    expect(store.data.has("k")).toBe(false);
  });
});

describe("revealMask", () => {
  const nobody = new Explored("k", null);

  test("is one byte per grid cell", () => {
    expect(revealMask(grid, nobody, far, 6, dungeon)).toHaveLength(grid.w * grid.h);
  });

  test("an unexplored room far from the player is hidden", () => {
    const m = revealMask(grid, nobody, far, 6, dungeon);
    for (const [x, y] of [
      [3, 3],
      [0, 0],
      [33, 3],
      [63, 3],
    ] as const)
      expect(at(m, x, y)).toBe(0);
  });

  test("an explored room is fully visible, walls included", () => {
    const e = new Explored("k", null);
    e.add("c");
    const m = revealMask(grid, e, far, 6, dungeon);
    for (let y = 0; y < 7; y++) for (let x = 60; x < 67; x++) expect(at(m, x, y)).toBe(1);
    expect(at(m, 3, 3)).toBe(0); // room a stays hidden
  });

  test("corridor tiles of a corridor that touches an explored room are visible", () => {
    const e = new Explored("k", null);
    e.add("b"); // the `to` of one corridor and the `from` of the other
    const m = revealMask(grid, e, far, 6, dungeon);
    for (const x of [10, 11, 12, 40, 41]) expect(at(m, x, 3)).toBe(1);
    expect(at(m, 3, 3)).toBe(0); // but room a, at the far end, is still hidden
  });

  test("a corridor not touching any explored room stays hidden", () => {
    const e = new Explored("k", null);
    e.add("a");
    const m = revealMask(grid, e, far, 6, dungeon);
    expect(at(m, 11, 3)).toBe(1); // a -> b corridor
    expect(at(m, 41, 3)).toBe(0); // b -> c corridor
  });

  test("cells within Chebyshev distance 6 of the player are visible, 7 is not", () => {
    const m = revealMask(grid, nobody, { x: 50, y: 5 }, 6, dungeon);
    expect(at(m, 56, 5)).toBe(1); // dx = 6
    expect(at(m, 44, 5)).toBe(1);
    expect(at(m, 56, 9)).toBe(1); // corner of the window: dx 6, dy 4
    expect(at(m, 57, 5)).toBe(0); // dx = 7
    expect(at(m, 43, 5)).toBe(0);
  });

  test("the window is limited by distance in y too, and clipped at the grid edge", () => {
    const m = revealMask(grid, nobody, { x: 0, y: 0 }, 6, dungeon);
    expect(at(m, 6, 6)).toBe(1);
    expect(at(m, 6, 7)).toBe(0);
    expect(() =>
      revealMask(grid, nobody, { x: grid.w - 1, y: grid.h - 1 }, 6, dungeon),
    ).not.toThrow();
  });

  test("the default radius is 6", () => {
    const m = revealMask(grid, nobody, { x: 50, y: 5 }, undefined, dungeon);
    expect(at(m, 56, 5)).toBe(1);
    expect(at(m, 57, 5)).toBe(0);
  });
});

describe("filterByExplored", () => {
  test("keeps only items standing inside explored rooms", () => {
    const e = new Explored("k", null);
    e.add("b");
    const items = [
      { x: 31, y: 1 },
      { x: 33.5, y: 0 },
      { x: 1, y: 1 },
      { x: 62, y: 2 },
    ];
    expect(filterByExplored(items, grid, dungeon.rooms, e)).toEqual([items[0], items[1]]);
  });
});
