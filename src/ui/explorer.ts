// The explorer state machine (pure: no DOM, no canvas, no worker calls).
//
// The player walks a TileGrid. The game has three LEVELS, each with its own grid:
//   overview (the whole repo)  ->  room (a folder's hall + file chambers)  ->  file (one file).
// `step(state, action, scene)` takes the current state and one thing the user did, and returns
// the next state plus EFFECTS (things the outside world should do, like "load this room").
// It never changes its input; every call builds a new state object.
//
// Why effects instead of loading data here? Entering a room needs data from the worker, which
// arrives asynchronously. So `step` only says "enterRoom" and main.ts fetches the data, builds
// the new grid, then calls `enterLevel` (also pure) to switch. Going UP needs no new data
// (the stack remembers each level's grid and player position), so `step` does that itself.

import { isWalkable, Tile, type TileGrid } from "../render/raster";

export type Level =
  | { kind: "overview" }
  | { kind: "room"; roomId: string }
  | { kind: "file"; roomId: string; path: string };

export type Vec = { x: number; y: number };

/** A level we came from, with the exact grid and spot to return to. */
export type StackEntry = { level: Level; grid: TileGrid; player: Vec };

export type ExplorerState = {
  level: Level;
  player: Vec;
  grid: TileGrid;
  /** Levels we can go back up to; the last entry is the level directly above this one. */
  stack: StackEntry[];
};

export type Action =
  | { type: "move"; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  | { type: "up" }
  /** Enter / E: do whatever the cell under the player offers. */
  | { type: "interact" }
  /** Search result or similar: go to `target` from anywhere. */
  | { type: "jump"; target: Level }
  /** A mouse click or double-click on tile (x, y). */
  | { type: "click"; x: number; y: number; double?: boolean };

export type Effect =
  | { type: "enterRoom"; roomId: string }
  | { type: "enterFile"; path: string }
  | { type: "select"; path: string }
  | { type: "openCode"; path: string; line: number };

/** What sits on one cell of a room interior or file chamber (the overview uses `roomAt` instead). */
export type CellInfo =
  | { kind: "chamberDoor"; path: string }
  | { kind: "exit"; roomId: string; up: boolean }
  | { kind: "chest"; line: number; name: string }
  | { kind: "trap"; line: number; tag: string }
  | { kind: "lectern" }
  /** The door cell of a file chamber: walking onto it goes back up. */
  | { kind: "chamberExit" };

/** An overview room as the explorer needs to know it. */
export type RoomInfo = {
  roomId: string; // ENTRANCE_ROOM_ID ("/") for the repo root
  /** The room's primary folder path (what "select" reports). */
  folder: string;
  /** Labyrinths can be selected but never entered. */
  labyrinth: boolean;
  /** Floor cell a click moves the player to. */
  center: Vec;
};

/** Read-only questions about the current level, answered by data main.ts already has. */
export interface SceneLookup {
  /** Door, exit, chest, trap, lectern... on this cell, or null. */
  at(x: number, y: number): CellInfo | null;
  /** Room interior: path of the chamber whose rect (walls included) contains the cell. */
  chamberAt(x: number, y: number): string | null;
  /** Overview: the room whose rect (walls included) contains the cell; corridors give null. */
  roomAt(x: number, y: number): RoomInfo | null;
}

export type StepResult = { state: ExplorerState; effects: Effect[] };

/** True when both describe the same place (a file is identified by its path alone). */
export function sameLevel(a: Level, b: Level): boolean {
  if (a.kind === "overview") return b.kind === "overview";
  if (a.kind === "room") return b.kind === "room" && a.roomId === b.roomId;
  return b.kind === "file" && a.path === b.path;
}

/** The state at the start of a visit: overview level, nothing to go back to. */
export function initialState(grid: TileGrid, spawn: Vec): ExplorerState {
  return { level: { kind: "overview" }, player: spawn, grid, stack: [] };
}

/** Descends to `level`: remembers where we are now on the stack, then switches grid and spot. */
export function enterLevel(
  state: ExplorerState,
  level: Level,
  grid: TileGrid,
  spawn: Vec,
): ExplorerState {
  return {
    level,
    grid,
    player: spawn,
    stack: [...state.stack, { level: state.level, grid: state.grid, player: state.player }],
  };
}

const unchanged = (state: ExplorerState): StepResult => ({ state, effects: [] });

function tileAt(g: TileGrid, x: number, y: number): Tile | null {
  if (x < 0 || y < 0 || x >= g.w || y >= g.h) return null;
  return g.cells[y * g.w + x] as Tile;
}

const walkable = (g: TileGrid, x: number, y: number): boolean => {
  const t = tileAt(g, x, y);
  return t !== null && isWalkable(t);
};

/** Pops one level. At the top (nothing to go back to) it does nothing. */
function goUp(state: ExplorerState): StepResult {
  const top = state.stack[state.stack.length - 1];
  if (!top) return unchanged(state);
  return {
    state: {
      level: top.level,
      grid: top.grid,
      player: top.player,
      stack: state.stack.slice(0, -1),
    },
    effects: [],
  };
}

/** Overview: what pressing Enter/E (or double-clicking) inside a room does. */
function overviewInteract(room: RoomInfo | null): Effect[] {
  if (!room) return [];
  return room.labyrinth
    ? [{ type: "select", path: room.folder }]
    : [{ type: "enterRoom", roomId: room.roomId }];
}

/**
 * What the cell the player now stands on does. `from` is where the player just came from
 * (a move), or null for an explicit interact, which also re-fires things you are standing on.
 */
function trigger(state: ExplorerState, scene: SceneLookup, from: Vec | null): StepResult {
  const { level, player } = state;
  const cell = scene.at(player.x, player.y);

  if (level.kind === "overview") {
    const here = scene.roomAt(player.x, player.y);
    if (from === null) return { state, effects: overviewInteract(here) };
    const before = scene.roomAt(from.x, from.y);
    // Only entering a DIFFERENT room selects it; walking around inside one is silent.
    if (here && here.roomId !== before?.roomId)
      return { state, effects: [{ type: "select", path: here.folder }] };
    return unchanged(state);
  }

  if (level.kind === "room") {
    if (cell?.kind === "chamberDoor")
      return { state, effects: [{ type: "enterFile", path: cell.path }] };
    if (cell?.kind === "exit") {
      return cell.up
        ? goUp(state)
        : { state, effects: [{ type: "enterRoom", roomId: cell.roomId }] };
    }
    const chamber = scene.chamberAt(player.x, player.y);
    if (chamber === null) return unchanged(state);
    if (from === null) return { state, effects: [{ type: "enterFile", path: chamber }] };
    if (chamber !== scene.chamberAt(from.x, from.y))
      return { state, effects: [{ type: "select", path: chamber }] };
    return unchanged(state);
  }

  // File chamber
  switch (cell?.kind) {
    case "chamberExit":
      return goUp(state);
    case "chest":
    case "trap":
      return { state, effects: [{ type: "openCode", path: level.path, line: cell.line }] };
    case "lectern":
      return { state, effects: [{ type: "openCode", path: level.path, line: 1 }] };
    default:
      return unchanged(state);
  }
}

function move(state: ExplorerState, dx: number, dy: number, scene: SceneLookup): StepResult {
  const { player, grid } = state;
  const nx = player.x + dx;
  const ny = player.y + dy;
  if (!walkable(grid, nx, ny)) return unchanged(state);
  // No corner cutting: a diagonal step needs both neighbouring cells it squeezes between to be open.
  if (
    dx !== 0 &&
    dy !== 0 &&
    (!walkable(grid, player.x + dx, player.y) || !walkable(grid, player.x, player.y + dy))
  )
    return unchanged(state);
  const moved: ExplorerState = { ...state, player: { x: nx, y: ny } };
  return trigger(moved, scene, player);
}

function click(
  state: ExplorerState,
  x: number,
  y: number,
  double: boolean,
  scene: SceneLookup,
): StepResult {
  const { level } = state;
  if (level.kind === "overview") {
    const room = scene.roomAt(x, y);
    if (!room) return unchanged(state);
    const moved: ExplorerState = { ...state, player: { ...room.center } };
    return {
      state: moved,
      effects: double ? overviewInteract(room) : [{ type: "select", path: room.folder }],
    };
  }
  if (level.kind === "room") {
    const cell = scene.at(x, y);
    const path = cell?.kind === "chamberDoor" ? cell.path : scene.chamberAt(x, y);
    return path === null ? unchanged(state) : { state, effects: [{ type: "enterFile", path }] };
  }
  const cell = scene.at(x, y);
  if (cell?.kind === "chest" || cell?.kind === "trap")
    return { state, effects: [{ type: "openCode", path: level.path, line: cell.line }] };
  if (cell?.kind === "lectern")
    return { state, effects: [{ type: "openCode", path: level.path, line: 1 }] };
  return unchanged(state);
}

export function step(state: ExplorerState, action: Action, scene: SceneLookup): StepResult {
  switch (action.type) {
    case "move":
      return move(state, action.dx, action.dy, scene);
    case "up":
      return goUp(state);
    case "interact":
      return trigger(state, scene, null);
    case "click":
      return click(state, action.x, action.y, action.double === true, scene);
    case "jump": {
      const target = action.target;
      if (sameLevel(state.level, target)) return unchanged(state);
      if (target.kind === "overview") {
        // Everything is entered from the overview, so the bottom of the stack IS the overview.
        const bottom = state.stack[0];
        return bottom
          ? {
              state: { level: bottom.level, grid: bottom.grid, player: bottom.player, stack: [] },
              effects: [],
            }
          : unchanged(state);
      }
      // Rooms and files need data from the worker: ask for it; main.ts calls enterLevel afterwards.
      return {
        state,
        effects: [
          target.kind === "room"
            ? { type: "enterRoom", roomId: target.roomId }
            : { type: "enterFile", path: target.path },
        ],
      };
    }
  }
}

export type KeyCommand =
  | { type: "move"; dx: -1 | 0 | 1; dy: -1 | 0 | 1 }
  | { type: "interact" }
  | { type: "up" }
  | { type: "search" }
  | { type: "toggle"; what: "legend" | "minimap" | "fog" | "layout" | "view3d" }
  | { type: "zoom"; factor: number }
  | { type: "resetCamera" }
  | { type: "help" };

/** Keyboard map (spec section 7). */
export function keyCommand(key: string): KeyCommand | null {
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case "w":
    case "ArrowUp":
      return { type: "move", dx: 0, dy: -1 };
    case "s":
    case "ArrowDown":
      return { type: "move", dx: 0, dy: 1 };
    case "a":
    case "ArrowLeft":
      return { type: "move", dx: -1, dy: 0 };
    case "d":
    case "ArrowRight":
      return { type: "move", dx: 1, dy: 0 };
    case "Enter":
    case "e":
      return { type: "interact" };
    case "Escape":
    case "Backspace":
      return { type: "up" };
    case "/":
      return { type: "search" };
    case "l":
      return { type: "toggle", what: "legend" };
    case "m":
      return { type: "toggle", what: "minimap" };
    case "f":
      return { type: "toggle", what: "fog" };
    case "v": // "view"; `l` is already the legend
      return { type: "toggle", what: "layout" };
    case "3":
      return { type: "toggle", what: "view3d" };
    case "0": // the 3D camera looks straight down again
      return { type: "resetCamera" };
    case "?":
      return { type: "help" };
    case "+":
    case "=":
      return { type: "zoom", factor: 1.25 };
    case "-":
      return { type: "zoom", factor: 0.8 };
    default:
      return null;
  }
}
