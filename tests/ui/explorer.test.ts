import { describe, expect, test } from "vitest";
import { Tile, type TileGrid } from "../../src/render/raster";
import {
  enterLevel,
  initialState,
  keyCommand,
  step,
  type CellInfo,
  type ExplorerState,
  type Level,
  type SceneLookup,
} from "../../src/ui/explorer";

/** Builds a TileGrid from text rows: '#' wall, '.' floor, '+' door, ':' corridor, ' ' void. */
function gridOf(rows: string[]): TileGrid {
  const h = rows.length;
  const w = Math.max(...rows.map((r) => r.length));
  const cells = new Uint8Array(w * h);
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) {
      const ch = row[x] ?? " ";
      cells[y * w + x] =
        ch === "#"
          ? Tile.Wall
          : ch === "."
            ? Tile.Floor
            : ch === "+"
              ? Tile.Door
              : ch === ":"
                ? Tile.Corridor
                : Tile.Void;
    }
  });
  return { w, h, cells, roomAt: new Int32Array(w * h).fill(-1) };
}

const OVERVIEW: Level = { kind: "overview" };
const at = (x: number, y: number) => ({ x, y });

/** A scene with no triggers at all. */
const emptyScene: SceneLookup = { at: () => null, chamberAt: () => null, roomAt: () => null };

// ---------------------------------------------------------------- movement
describe("move", () => {
  const grid = gridOf(["#####", "#...#", "#.#.#", "#...#", "#####"]);
  const start = initialState(grid, at(1, 1));

  test("into a wall: state is unchanged, no effects", () => {
    const r = step(start, { type: "move", dx: -1, dy: 0 }, emptyScene);
    expect(r.state).toBe(start);
    expect(r.effects).toEqual([]);
  });

  test("outside the grid or into void: unchanged", () => {
    const edge = initialState(gridOf(["..", ".."]), at(0, 0));
    expect(step(edge, { type: "move", dx: -1, dy: 0 }, emptyScene).state).toBe(edge);
    const voidGrid = initialState(gridOf([".  "]), at(0, 0));
    expect(step(voidGrid, { type: "move", dx: 1, dy: 0 }, emptyScene).state).toBe(voidGrid);
  });

  test("onto floor moves the player and leaves the old state untouched", () => {
    const r = step(start, { type: "move", dx: 1, dy: 0 }, emptyScene);
    expect(r.state.player).toEqual(at(2, 1));
    expect(start.player).toEqual(at(1, 1));
  });

  test("diagonal corner cutting is blocked", () => {
    const g = gridOf(["#####", "#.#.#", "#...#", "#####"]);
    const s = initialState(g, at(1, 1));
    // Target (2,2) is floor, but (2,1) is a wall: cutting the corner is not allowed.
    expect(step(s, { type: "move", dx: 1, dy: 1 }, emptyScene).state).toBe(s);
  });

  test("diagonal is allowed when both orthogonal neighbours are open", () => {
    const g = gridOf(["#####", "#...#", "#...#", "#####"]);
    const s = initialState(g, at(1, 1));
    expect(step(s, { type: "move", dx: 1, dy: 1 }, emptyScene).state.player).toEqual(at(2, 2));
  });

  test("doors and corridors are walkable", () => {
    const g = gridOf([".+:"]);
    let s = initialState(g, at(0, 0));
    s = step(s, { type: "move", dx: 1, dy: 0 }, emptyScene).state;
    s = step(s, { type: "move", dx: 1, dy: 0 }, emptyScene).state;
    expect(s.player).toEqual(at(2, 0));
  });
});

// ---------------------------------------------------------------- overview
describe("overview", () => {
  //  root room = x0..4, corridor x5..6, room "src" = x7..11 (top), labyrinth = x7..11 (bottom)
  const grid = gridOf([
    "#####  #####",
    "#...+::+...#",
    "#####  #####",
    "            ",
    "       #####",
    "       #...#",
    "       #####",
  ]);
  const scene: SceneLookup = {
    at: () => null,
    chamberAt: () => null,
    roomAt: (x, y) => {
      if (x <= 4 && y <= 2) return { roomId: "/", folder: "", labyrinth: false, center: at(2, 1) };
      if (x >= 7 && y <= 2)
        return { roomId: "src", folder: "src", labyrinth: false, center: at(9, 1) };
      if (x >= 7 && y >= 4)
        return {
          roomId: "node_modules",
          folder: "node_modules",
          labyrinth: true,
          center: at(9, 5),
        };
      return null;
    },
  };

  test("walking from a corridor into a room selects that room's primary folder", () => {
    const r = step(initialState(grid, at(6, 1)), { type: "move", dx: 1, dy: 0 }, scene); // (7,1) is room src's door
    expect(r.state.player).toEqual(at(7, 1));
    expect(r.effects).toEqual([{ type: "select", path: "src" }]);
  });

  test("moving inside one room, or out into a corridor, emits nothing", () => {
    const s = initialState(grid, at(8, 1));
    expect(step(s, { type: "move", dx: 1, dy: 0 }, scene).effects).toEqual([]);
    const door = initialState(grid, at(7, 1));
    expect(step(door, { type: "move", dx: -1, dy: 0 }, scene).effects).toEqual([]);
  });

  test("interact inside a normal room enters it (the root room has id '/')", () => {
    const inSrc = initialState(grid, at(9, 1));
    expect(step(inSrc, { type: "interact" }, scene).effects).toEqual([
      { type: "enterRoom", roomId: "src" },
    ]);
    const inRoot = initialState(grid, at(2, 1));
    expect(step(inRoot, { type: "interact" }, scene).effects).toEqual([
      { type: "enterRoom", roomId: "/" },
    ]);
  });

  test("interact inside a labyrinth only selects (labyrinths cannot be entered)", () => {
    const s = initialState(grid, at(9, 5));
    expect(step(s, { type: "interact" }, scene).effects).toEqual([
      { type: "select", path: "node_modules" },
    ]);
  });

  test("interact in a corridor does nothing", () => {
    const s = initialState(grid, at(5, 1));
    expect(step(s, { type: "interact" }, scene)).toEqual({ state: s, effects: [] });
  });

  test("click on a room moves the player to its centre and selects; double-click enters", () => {
    const s = initialState(grid, at(2, 1));
    const single = step(s, { type: "click", x: 8, y: 1 }, scene);
    expect(single.state.player).toEqual(at(9, 1));
    expect(single.effects).toEqual([{ type: "select", path: "src" }]);
    const dbl = step(s, { type: "click", x: 8, y: 1, double: true }, scene);
    expect(dbl.state.player).toEqual(at(9, 1));
    expect(dbl.effects).toEqual([{ type: "enterRoom", roomId: "src" }]);
    const lab = step(s, { type: "click", x: 9, y: 5, double: true }, scene);
    expect(lab.effects).toEqual([{ type: "select", path: "node_modules" }]);
  });

  test("click on empty space does nothing", () => {
    const s = initialState(grid, at(2, 1));
    expect(step(s, { type: "click", x: 5, y: 1 }, scene)).toEqual({ state: s, effects: [] });
  });
});

// ---------------------------------------------------------------- room interior
describe("room interior", () => {
  //   chamber (x0..4, y0..2) with its door at (2,2); hall row y4; up exit (0,4); child exit (8,4)
  const grid = gridOf([
    "#####    ",
    "#...#    ",
    "##+##    ",
    "#########",
    "+.......+",
    "#########",
  ]);
  const cells: Record<string, CellInfo> = {
    "2,2": { kind: "chamberDoor", path: "src/a.ts" },
    "0,4": { kind: "exit", roomId: "", up: true },
    "8,4": { kind: "exit", roomId: "src/kid", up: false },
  };
  const scene: SceneLookup = {
    at: (x, y) => cells[`${x},${y}`] ?? null,
    chamberAt: (x, y) => (x >= 0 && x <= 4 && y >= 0 && y <= 2 ? "src/a.ts" : null),
    roomAt: () => null,
  };
  const level: Level = { kind: "room", roomId: "src" };
  const overviewGrid = gridOf(["...."]);
  const inRoom = (p: { x: number; y: number }, g: TileGrid = grid): ExplorerState =>
    enterLevel(initialState(overviewGrid, at(1, 0)), level, g, p);

  test("stepping onto a chamber door emits enterFile", () => {
    const r = step(inRoom(at(2, 1)), { type: "move", dx: 0, dy: 1 }, scene);
    expect(r.effects).toEqual([{ type: "enterFile", path: "src/a.ts" }]);
  });

  test("stepping into a chamber's rect selects its file once", () => {
    const row = gridOf(["....."]);
    const sc: SceneLookup = {
      at: () => null,
      chamberAt: (x) => (x <= 2 ? "src/a.ts" : null),
      roomAt: () => null,
    };
    const r = step(inRoom(at(3, 0), row), { type: "move", dx: -1, dy: 0 }, sc);
    expect(r.effects).toEqual([{ type: "select", path: "src/a.ts" }]);
    expect(step(r.state, { type: "move", dx: -1, dy: 0 }, sc).effects).toEqual([]); // still the same chamber
  });

  test("stepping onto a child exit emits enterRoom(child)", () => {
    const r = step(inRoom(at(7, 4)), { type: "move", dx: 1, dy: 0 }, scene);
    expect(r.effects).toEqual([{ type: "enterRoom", roomId: "src/kid" }]);
  });

  test("stepping onto the up exit goes up, restoring the overview", () => {
    const r = step(inRoom(at(1, 4)), { type: "move", dx: -1, dy: 0 }, scene);
    expect(r.state.level).toEqual(OVERVIEW);
    expect(r.state.grid).toBe(overviewGrid);
    expect(r.state.player).toEqual(at(1, 0));
    expect(r.effects).toEqual([]);
  });

  test("click on a chamber jumps into that file; elsewhere nothing", () => {
    const s = inRoom(at(4, 4));
    expect(step(s, { type: "click", x: 3, y: 1 }, scene).effects).toEqual([
      { type: "enterFile", path: "src/a.ts" },
    ]);
    expect(step(s, { type: "click", x: 5, y: 4 }, scene)).toEqual({ state: s, effects: [] });
  });

  test("interact on a chamber door, or inside the chamber, enters it", () => {
    expect(step(inRoom(at(2, 2)), { type: "interact" }, scene).effects).toEqual([
      { type: "enterFile", path: "src/a.ts" },
    ]);
    expect(step(inRoom(at(1, 1)), { type: "interact" }, scene).effects).toEqual([
      { type: "enterFile", path: "src/a.ts" },
    ]);
  });
});

// ---------------------------------------------------------------- file chamber
describe("file chamber", () => {
  //  door at (2,4); lectern (2,3); chest (1,1) line 12; trap (3,1) line 30
  const grid = gridOf(["#####", "#...#", "#...#", "#...#", "##+##"]);
  const cells: Record<string, CellInfo> = {
    "2,4": { kind: "chamberExit" },
    "2,3": { kind: "lectern" },
    "1,1": { kind: "chest", line: 12, name: "parse" },
    "3,1": { kind: "trap", line: 30, tag: "TODO" },
  };
  const scene: SceneLookup = {
    at: (x, y) => cells[`${x},${y}`] ?? null,
    chamberAt: () => null,
    roomAt: () => null,
  };
  const level: Level = { kind: "file", roomId: "src", path: "src/a.ts" };
  const roomGrid = gridOf(["......"]);
  const inRoomState = enterLevel(
    initialState(gridOf(["...."]), at(0, 0)),
    { kind: "room", roomId: "src" },
    roomGrid,
    at(4, 0),
  );
  const inFile = (p: { x: number; y: number }): ExplorerState =>
    enterLevel(inRoomState, level, grid, p);

  test("stepping onto a chest opens the code at its line", () => {
    const r = step(inFile(at(1, 2)), { type: "move", dx: 0, dy: -1 }, scene);
    expect(r.effects).toEqual([{ type: "openCode", path: "src/a.ts", line: 12 }]);
  });

  test("a trap opens its line; the lectern opens line 1", () => {
    expect(step(inFile(at(3, 2)), { type: "move", dx: 0, dy: -1 }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 30 },
    ]);
    expect(step(inFile(at(2, 2)), { type: "move", dx: 0, dy: 1 }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 1 },
    ]);
  });

  test("the door cell goes up with the previous room position restored", () => {
    const r = step(inFile(at(2, 3)), { type: "move", dx: 0, dy: 1 }, scene);
    expect(r.state.level).toEqual({ kind: "room", roomId: "src" });
    expect(r.state.grid).toBe(roomGrid);
    expect(r.state.player).toEqual(at(4, 0));
    expect(r.state.stack).toHaveLength(1);
  });

  test("interact re-emits the effect of the cell you stand on", () => {
    expect(step(inFile(at(1, 1)), { type: "interact" }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 12 },
    ]);
    expect(step(inFile(at(2, 3)), { type: "interact" }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 1 },
    ]);
    expect(step(inFile(at(2, 2)), { type: "interact" }, scene).effects).toEqual([]);
  });

  test("clicking a chest or the lectern opens code; elsewhere (even the door) nothing", () => {
    const s = inFile(at(2, 2));
    expect(step(s, { type: "click", x: 1, y: 1 }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 12 },
    ]);
    expect(step(s, { type: "click", x: 2, y: 3 }, scene).effects).toEqual([
      { type: "openCode", path: "src/a.ts", line: 1 },
    ]);
    expect(step(s, { type: "click", x: 2, y: 2 }, scene)).toEqual({ state: s, effects: [] });
    expect(step(s, { type: "click", x: 2, y: 4 }, scene)).toEqual({ state: s, effects: [] });
  });
});

// ---------------------------------------------------------------- up / enterLevel / jump
describe("up, enterLevel and jump", () => {
  const ovGrid = gridOf(["....", "...."]);
  const roomGrid = gridOf(["######", "#....#"]);
  const fileGrid = gridOf(["###", "#.#"]);
  const room: Level = { kind: "room", roomId: "src" };
  const file: Level = { kind: "file", roomId: "src", path: "src/a.ts" };

  test("up on an empty stack (the overview) does nothing", () => {
    const s = initialState(ovGrid, at(1, 1));
    const r = step(s, { type: "up" }, emptyScene);
    expect(r).toEqual({ state: s, effects: [] });
    expect(r.state).toBe(s);
  });

  test("enterLevel pushes the current level, grid and player; up restores them", () => {
    const s0 = initialState(ovGrid, at(2, 1));
    const s1 = enterLevel(s0, room, roomGrid, at(1, 1));
    expect(s1.level).toEqual(room);
    expect(s1.grid).toBe(roomGrid);
    expect(s1.player).toEqual(at(1, 1));
    expect(s1.stack).toEqual([{ level: OVERVIEW, grid: ovGrid, player: at(2, 1) }]);
    expect(s0.stack).toEqual([]); // pure: the old state is untouched

    const back = step(s1, { type: "up" }, emptyScene).state;
    expect(back.level).toEqual(OVERVIEW);
    expect(back.grid).toBe(ovGrid);
    expect(back.player).toEqual(at(2, 1));
    expect(back.stack).toEqual([]);
  });

  test("up from a file returns to the room at the remembered position", () => {
    let s = initialState(ovGrid, at(0, 0));
    s = enterLevel(s, room, roomGrid, at(1, 1));
    s = step(s, { type: "move", dx: 1, dy: 0 }, emptyScene).state; // wander in the room
    s = enterLevel(s, file, fileGrid, at(1, 1));
    const up = step(s, { type: "up" }, emptyScene).state;
    expect(up.level).toEqual(room);
    expect(up.grid).toBe(roomGrid);
    expect(up.player).toEqual(at(2, 1));
  });

  test("jump to a room or file only asks for it; entering pushes the stack", () => {
    const s = initialState(ovGrid, at(0, 0));
    const toRoom = step(s, { type: "jump", target: room }, emptyScene);
    expect(toRoom.state).toBe(s);
    expect(toRoom.effects).toEqual([{ type: "enterRoom", roomId: "src" }]);

    const inRoom = enterLevel(s, room, roomGrid, at(1, 1));
    const toFile = step(inRoom, { type: "jump", target: file }, emptyScene);
    expect(toFile.effects).toEqual([{ type: "enterFile", path: "src/a.ts" }]);
    const inFile = enterLevel(toFile.state, file, fileGrid, at(1, 1));
    expect(inFile.stack).toHaveLength(2);
  });

  test("jump to the overview unwinds the whole stack", () => {
    let s = initialState(ovGrid, at(3, 1));
    s = enterLevel(s, room, roomGrid, at(1, 1));
    s = enterLevel(s, file, fileGrid, at(1, 1));
    const r = step(s, { type: "jump", target: OVERVIEW }, emptyScene);
    expect(r.state.level).toEqual(OVERVIEW);
    expect(r.state.grid).toBe(ovGrid);
    expect(r.state.player).toEqual(at(3, 1));
    expect(r.state.stack).toEqual([]);
  });

  test("jump to the level you are already on is a no-op", () => {
    const s = enterLevel(initialState(ovGrid, at(0, 0)), room, roomGrid, at(1, 1));
    expect(step(s, { type: "jump", target: room }, emptyScene)).toEqual({ state: s, effects: [] });
    const o = initialState(ovGrid, at(0, 0));
    expect(step(o, { type: "jump", target: OVERVIEW }, emptyScene)).toEqual({
      state: o,
      effects: [],
    });
  });
});

// ---------------------------------------------------------------- keyboard
describe("keyCommand", () => {
  test("WASD and arrows move", () => {
    expect(keyCommand("w")).toEqual({ type: "move", dx: 0, dy: -1 });
    expect(keyCommand("A")).toEqual({ type: "move", dx: -1, dy: 0 });
    expect(keyCommand("ArrowDown")).toEqual({ type: "move", dx: 0, dy: 1 });
    expect(keyCommand("ArrowRight")).toEqual({ type: "move", dx: 1, dy: 0 });
    expect(keyCommand("d")).toEqual({ type: "move", dx: 1, dy: 0 });
  });

  test("Enter / E interact, Esc / Backspace go up, / searches, +/- zoom", () => {
    expect(keyCommand("Enter")).toEqual({ type: "interact" });
    expect(keyCommand("e")).toEqual({ type: "interact" });
    expect(keyCommand("Escape")).toEqual({ type: "up" });
    expect(keyCommand("Backspace")).toEqual({ type: "up" });
    expect(keyCommand("/")).toEqual({ type: "search" });
    expect(keyCommand("+")).toEqual({ type: "zoom", factor: 1.25 });
    expect(keyCommand("=")).toEqual({ type: "zoom", factor: 1.25 });
    expect(keyCommand("-")).toEqual({ type: "zoom", factor: 0.8 });
  });

  test("L and M toggle the legend and the minimap", () => {
    expect(keyCommand("l")).toEqual({ type: "toggle", what: "legend" });
    expect(keyCommand("L")).toEqual({ type: "toggle", what: "legend" });
    expect(keyCommand("m")).toEqual({ type: "toggle", what: "minimap" });
  });

  test("F toggles the fog of war", () => {
    expect(keyCommand("f")).toEqual({ type: "toggle", what: "fog" });
    expect(keyCommand("F")).toEqual({ type: "toggle", what: "fog" });
  });

  test("3 toggles the 3D view, 0 resets the 3D camera", () => {
    expect(keyCommand("3")).toEqual({ type: "toggle", what: "view3d" });
    expect(keyCommand("0")).toEqual({ type: "resetCamera" });
  });

  test("unknown keys map to nothing", () => {
    for (const k of ["x", "Tab", "Shift", "4"]) expect(keyCommand(k)).toBeNull();
  });
});
