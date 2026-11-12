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
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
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
    expect(isWalkable(view.grid.cells[view.spawn.y * view.grid.w + view.spawn.x] as Tile)).toBe(true);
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
    expect(view.lookup.roomAt(lab!.rect.x + 1, lab!.rect.y + 1)).toMatchObject({ labyrinth: true, folder: "node_modules" });
  });

  test("the entrance is selected as the root folder", () => {
    expect(view.lookup.roomAt(view.spawn.x, view.spawn.y)).toMatchObject({ folder: "", labyrinth: false });
  });
});

describe("interior view", () => {
  const room = dungeon.rooms.find((r) => r.folders.includes("src")) ?? dungeon.rooms[0]!;
  const files = tree.nodes.filter((n) => n.type === "file" && room.folders.includes(dirname(n.path)));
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
    const s = enterLevel(initialState(overview.grid, overview.spawn), { kind: "room", roomId: room.id }, view.grid, view.spawn);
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
    for (const c of chamber.chests) expect(view.lookup.at(c.x, c.y)).toMatchObject({ kind: "chest", line: c.line });
    for (const t of chamber.traps) expect(view.lookup.at(t.x, t.y)).toMatchObject({ kind: "trap", line: t.line });
    expect(view.entities.filter((e) => e.kind === "chest")).toHaveLength(2);
    expect(view.entities.filter((e) => e.kind === "trap")).toHaveLength(1);
  });

  test("every chest and trap is reachable from the lectern", () => {
    const seen = reachable(view.grid, view.spawn);
    for (const c of [...chamber.chests, ...chamber.traps]) expect(seen.has(`${c.x},${c.y}`)).toBe(true);
    expect(seen.has(`${chamber.door.x},${chamber.door.y}`)).toBe(true);
  });
});
