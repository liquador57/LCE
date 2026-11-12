import { describe, expect, test } from "vitest";
import { dirname } from "../../src/core/paths";
import { generate } from "../../src/generator/generate";
import { generateFileChamber, generateRoomInterior } from "../../src/generator/interior";
import { isWalkable, type Tile, type TileGrid } from "../../src/render/raster";
import { normalize } from "../../src/scanner/normalize";
import { enterLevel, initialState, step } from "../../src/ui/explorer";
import { buildChamberView, buildInteriorView, buildOverviewView } from "../../src/ui/scenes";
import { fixtureEntries } from "../helpers/fixture";

const tree = normalize(fixtureEntries(), { kind: "local", name: "sample-repo" });
const dungeon = generate(tree, "s");

/** Every walkable cell reachable from `from` by 4-way moves. */
function reachable(grid: TileGrid, from: { x: number; y: number }): Set<string> {
  const seen = new Set<string>([`${from.x},${from.y}`]);
  const queue = [from];
  while (queue.length > 0) {
    const p = queue.pop() as { x: number; y: number };
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const) {
      const x = p.x + dx;
      const y = p.y + dy;
      const k = `${x},${y}`;
      if (x < 0 || y < 0 || x >= grid.w || y >= grid.h || seen.has(k)) continue;
      if (!isWalkable(grid.cells[y * grid.w + x] as Tile)) continue;
      seen.add(k);
      queue.push({ x, y });
    }
  }
  return seen;
}

describe("overview view", () => {
  const view = buildOverviewView(dungeon, "sample-repo");

  test("spawns on a walkable cell inside the entrance room", () => {
    const here = view.lookup.roomAt(view.spawn.x, view.spawn.y);
    expect(here?.roomId).toBe(dungeon.rooms.find((r) => r.kind === "entrance")?.id);
    expect(isWalkable(view.grid.cells[view.spawn.y * view.grid.w + view.spawn.x] as Tile)).toBe(
      true,
    );
  });

  test("every room's centre can be walked to from the spawn", () => {
    const seen = reachable(view.grid, view.spawn);
    for (const room of dungeon.rooms) {
      const c = view.lookup.roomAt(room.rect.x + 1, room.rect.y + 1);
      expect(c?.roomId).toBe(room.id);
      expect(seen.has(`${c?.center.x},${c?.center.y}`)).toBe(true);
    }
  });

  test("corridors and empty space belong to no room; labyrinths are flagged", () => {
    const corridor = dungeon.corridors[0]?.tiles[0];
    if (corridor) expect(view.lookup.roomAt(corridor[0], corridor[1])).toBeNull();
    expect(view.lookup.roomAt(-1, -1)).toBeNull();
    const lab = dungeon.rooms.find((r) => r.kind === "labyrinth");
    expect(lab).toBeDefined();
    expect(view.lookup.roomAt(lab!.rect.x + 1, lab!.rect.y + 1)).toMatchObject({
      labyrinth: true,
      folder: "node_modules",
    });
  });

  test("the entrance is selected as the root folder", () => {
    expect(view.lookup.roomAt(view.spawn.x, view.spawn.y)).toMatchObject({
      folder: "",
      labyrinth: false,
    });
  });
});

describe("interior view", () => {
  const room = dungeon.rooms.find((r) => r.folders.includes("src")) ?? dungeon.rooms[0]!;
  const files = tree.nodes.filter(
    (n) => n.type === "file" && room.folders.includes(dirname(n.path)),
  );
  const kids = dungeon.rooms.filter((r) => r.parent === room.id).map((r) => r.id);
  const interior = generateRoomInterior(room, files, kids, dungeon.seed);
  const view = buildInteriorView(interior);

  test("spawns in the hall right of the up exit, without triggering anything", () => {
    const up = interior.exits.find((e) => e.up)!;
    expect(view.spawn).toEqual({ x: up.x + 1, y: up.y });
    expect(view.lookup.at(view.spawn.x, view.spawn.y)).toBeNull();
  });

  test("every chamber door and exit is reachable and reports its trigger", () => {
    const seen = reachable(view.grid, view.spawn);
    for (const c of interior.chambers) {
      expect(seen.has(`${c.door.x},${c.door.y}`)).toBe(true);
      expect(view.lookup.at(c.door.x, c.door.y)).toEqual({ kind: "chamberDoor", path: c.path });
      expect(view.lookup.chamberAt(c.rect.x + 1, c.rect.y + 1)).toBe(c.path);
    }
    for (const e of interior.exits) {
      expect(seen.has(`${e.x},${e.y}`)).toBe(true);
      expect(view.lookup.at(e.x, e.y)).toEqual({ kind: "exit", roomId: e.roomId, up: e.up });
    }
    expect(view.entities.filter((e) => e.kind === "exit")).toHaveLength(interior.exits.length);
    expect(view.lookup.chamberAt(interior.hall.x + 2, interior.hall.y + 2)).toBeNull();
  });

  test("walking from the spawn onto the up exit goes up", () => {
    const overview = buildOverviewView(dungeon, "sample-repo");
    const s = enterLevel(
      initialState(overview.grid, overview.spawn),
      { kind: "room", roomId: room.id },
      view.grid,
      view.spawn,
    );
    const r = step(s, { type: "move", dx: -1, dy: 0 }, view.lookup);
    expect(r.state.level).toEqual({ kind: "overview" });
    expect(r.state.player).toEqual(overview.spawn);
  });
});

describe("chamber view", () => {
  const chamber = generateFileChamber(
    "src/a.ts",
    400,
    [
      { name: "alpha", kind: "function", line: 3 },
      { name: "Beta", kind: "class", line: 20 },
    ],
    [{ line: 7, tag: "TODO" }],
    "s",
  );
  const view = buildChamberView(chamber);

  test("spawns on the lectern; door, chests and traps report their cells", () => {
    expect(view.spawn).toEqual(chamber.lectern);
    expect(view.lookup.at(chamber.lectern.x, chamber.lectern.y)).toEqual({ kind: "lectern" });
    expect(view.lookup.at(chamber.door.x, chamber.door.y)).toEqual({ kind: "chamberExit" });
    for (const c of chamber.chests)
      expect(view.lookup.at(c.x, c.y)).toMatchObject({ kind: "chest", line: c.line });
    for (const t of chamber.traps)
      expect(view.lookup.at(t.x, t.y)).toMatchObject({ kind: "trap", line: t.line });
    expect(view.entities.filter((e) => e.kind === "chest")).toHaveLength(2);
    expect(view.entities.filter((e) => e.kind === "trap")).toHaveLength(1);
  });

  test("every chest and trap is reachable from the lectern", () => {
    const seen = reachable(view.grid, view.spawn);
    for (const c of [...chamber.chests, ...chamber.traps])
      expect(seen.has(`${c.x},${c.y}`)).toBe(true);
    expect(seen.has(`${chamber.door.x},${chamber.door.y}`)).toBe(true);
  });
});

describe("signal glyphs", () => {
  const srcRoom = dungeon.rooms.find((r) => r.folders.includes("src/util")) ?? dungeon.rooms[0]!;
  const entityAt = (
    v: { entities: { kind: string; x: number; y: number; tier?: number }[] },
    x: number,
    y: number,
  ) => v.entities.filter((e) => e.x === x && e.y === y);

  test("overview: a room gets one badge, the strongest signal among its files, on its top-left floor cell", () => {
    const features = {
      "src/util/math.ts": [{ kind: "glow" }, { kind: "trap", count: 1 }],
      "src/util/strings.ts": [{ kind: "boss", tier: 2 }, { kind: "monster" }],
    } as never;
    const view = buildOverviewView(dungeon, "sample-repo", features);
    expect(entityAt(view, srcRoom.rect.x + 1, srcRoom.rect.y + 1)).toEqual([
      { kind: "boss", x: srcRoom.rect.x + 1, y: srcRoom.rect.y + 1, tier: 2 },
    ]);
    expect(view.entities.filter((e) => e.kind !== "labyrinth")).toHaveLength(1);
  });

  test("overview: ranking is boss 1 > 2 > 3 > monster > trap > glow > cobweb; cobweb draws as a ghost", () => {
    const pick = (...fs: unknown[]) =>
      buildOverviewView(dungeon, "r", { "src/util/math.ts": fs } as never).entities.filter(
        (e) => e.kind !== "labyrinth",
      )[0];
    expect(pick({ kind: "monster" }, { kind: "boss", tier: 3 })).toMatchObject({
      kind: "boss",
      tier: 3,
    });
    expect(pick({ kind: "trap", count: 1 }, { kind: "monster" })).toMatchObject({
      kind: "monster",
    });
    expect(pick({ kind: "glow" }, { kind: "trap", count: 1 })).toMatchObject({ kind: "trap" });
    expect(pick({ kind: "cobweb" }, { kind: "glow" })).toMatchObject({ kind: "glow" });
    expect(pick({ kind: "cobweb" })).toMatchObject({ kind: "ghost" });
  });

  test("overview: no features means no extra glyphs; labyrinth rooms keep only the maze glyph", () => {
    expect(buildOverviewView(dungeon, "r").entities.filter((e) => e.kind !== "labyrinth")).toEqual(
      [],
    );
    const t = normalize(
      [
        { path: "src/a.ts", kind: "file", size: 5 },
        { path: "node_modules/x/i.js", kind: "file", size: 5 },
      ],
      { kind: "local", name: "r" },
    );
    const d = generate(t, "s");
    const lab = d.rooms.find((r) => r.kind === "labyrinth")!;
    const view = buildOverviewView(d, "r", {
      "node_modules/x/i.js": [{ kind: "boss", tier: 1 }],
    } as never);
    expect(view.entities.filter((e) => e.kind === "boss")).toEqual([]);
    expect(view.entities.filter((e) => e.kind === "labyrinth")).toHaveLength(1);
    expect(lab.kind).toBe("labyrinth");
  });

  test("interior: up to two glyphs per chamber, on its floor, boss with its tier", () => {
    const files = tree.nodes.filter(
      (n) => n.type === "file" && srcRoom.folders.includes(dirname(n.path)),
    );
    const interior = generateRoomInterior(srcRoom, files, [], dungeon.seed);
    const c = interior.chambers[0]!;
    const view = buildInteriorView(interior, {
      [c.path]: [{ kind: "boss", tier: 1 }, { kind: "trap", count: 2 }, { kind: "glow" }],
    } as never);
    const glyphs = view.entities.filter((e) => e.kind !== "exit");
    expect(glyphs.map((e) => e.kind)).toEqual(c.rect.w - 2 >= 2 ? ["boss", "trap"] : ["boss"]);
    expect(glyphs[0]).toMatchObject({ kind: "boss", tier: 1 });
    for (const g of glyphs) {
      expect(g.x).toBeGreaterThan(c.rect.x);
      expect(g.x).toBeLessThan(c.rect.x + c.rect.w - 1);
      expect(g.y).toBeGreaterThan(c.rect.y);
      expect(g.y).toBeLessThan(c.rect.y + c.rect.h - 1);
      expect(view.lookup.at(g.x, g.y)).toBeNull(); // never in the doorway
    }
  });

  test("chamber: the strongest non-trap signal sits in the top-right floor corner", () => {
    const chamber = generateFileChamber("src/a.ts", 10, [], [], "s");
    const view = buildChamberView(chamber, [
      { kind: "trap", count: 4 },
      { kind: "glow" },
      { kind: "monster" },
    ]);
    const corner = chamber.size.w - 2;
    expect(view.entities.filter((e) => e.x === corner && e.y === 1)).toEqual([
      { kind: "monster", x: corner, y: 1 },
    ]);
    expect(view.entities.filter((e) => e.kind === "trap")).toHaveLength(0); // traps come from the chamber only
  });

  test("chamber: an occupied corner is skipped, and a file with only a trap feature adds nothing", () => {
    const chamber = generateFileChamber(
      "src/a.ts",
      10,
      [{ name: "f", kind: "function", line: 1 }],
      [],
      "s",
    );
    const first = chamber.chests[0]!; // the walk starts at the top-left corner cell
    const view = buildChamberView(chamber, [{ kind: "glow" }]);
    const glow = view.entities.find((e) => e.kind === "glow")!;
    expect(`${glow.x},${glow.y}`).not.toBe(`${first.x},${first.y}`);
    expect(
      buildChamberView(chamber, [{ kind: "trap", count: 1 }]).entities.map((e) => e.kind),
    ).toEqual(["lectern", "chest"]);
  });
});
