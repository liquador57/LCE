// Builds, for each of the three levels, everything the explorer and the renderer need:
// the tile grid, the SceneLookup the state machine asks questions of, the glyphs (entities),
// the text labels, and where the player starts. Pure (no DOM, no canvas): it only reads
// generator output, so it is unit tested.

import { basename } from "../core/paths";
import type { Dungeon } from "../core/types";
import type { FileChamber, RoomInterior } from "../generator/interior";
import { rasterizeChamber, rasterizeDungeon, rasterizeInterior, type TileGrid } from "../render/raster";
import type { Entity, Label } from "../render/renderer";
import type { CellInfo, RoomInfo, SceneLookup, Vec } from "./explorer";

export type SceneView = {
  grid: TileGrid;
  lookup: SceneLookup;
  entities: Entity[];
  labels: Label[];
  /** Where the player appears when this level is entered. */
  spawn: Vec;
};

/** Roughly how many tiles wide a label is at zoom 1 (about 7 px per character plus padding; a tile is 16 px). */
const labelWidthTiles = (text: string): number => (text.length * 7 + 8) / 16;

const key = (x: number, y: number): string => `${x},${y}`;

/** The no-answer lookup used for the questions a level never asks. */
const none = { at: (): null => null, chamberAt: (): null => null, roomAt: (): null => null };

/** Level 1. Labels sit above each room; labyrinths get a maze glyph. */
export function buildOverviewView(dungeon: Dungeon, repoName: string): SceneView {
  const grid = rasterizeDungeon(dungeon);
  const labels: Label[] = [];
  const entities: Entity[] = [];
  const infos: RoomInfo[] = dungeon.rooms.map((room) => {
    const { x, y, w, h } = room.rect;
    const folder = room.folders[0] ?? room.id;
    const text =
      room.kind === "entrance" ? repoName : room.kind === "labyrinth" ? `${basename(folder)} (labyrinth)` : basename(folder);
    labels.push({ x: x + Math.floor(w / 2) + 0.5, y, text }); // centered above the room's top wall
    const center = { x: x + Math.floor(w / 2), y: y + Math.floor(h / 2) };
    if (room.kind === "labyrinth") entities.push({ kind: "labyrinth", x: center.x, y: center.y });
    return { roomId: room.id, folder, labyrinth: room.kind === "labyrinth", center };
  });

  const entrance = dungeon.rooms.findIndex((r) => r.kind === "entrance");
  const spawn = { ...(infos[Math.max(0, entrance)]?.center ?? { x: 0, y: 0 }) };
  const lookup: SceneLookup = {
    ...none,
    roomAt: (x, y) => {
      if (x < 0 || y < 0 || x >= grid.w || y >= grid.h) return null;
      const i = grid.roomAt[y * grid.w + x] as number;
      return i < 0 ? null : (infos[i] ?? null);
    },
  };
  return { grid, lookup, entities, labels, spawn };
}

/** Level 2: a room's hall with its chambers. */
export function buildInteriorView(interior: RoomInterior): SceneView {
  const grid = rasterizeInterior(interior);
  const cells = new Map<string, CellInfo>();
  for (const c of interior.chambers) cells.set(key(c.door.x, c.door.y), { kind: "chamberDoor", path: c.path });
  for (const e of interior.exits) cells.set(key(e.x, e.y), { kind: "exit", roomId: e.roomId, up: e.up });

  const labels: Label[] = interior.chambers.map((c) => ({
    x: c.rect.x + c.rect.w / 2,
    y: c.rect.y,
    text: basename(c.path),
  }));
  const entities: Entity[] = [];
  for (const e of interior.exits) {
    entities.push({ kind: "exit", x: e.x, y: e.y });
    // The up exit is on the hall's left wall and child exits on the right wall: nudge each label inward.
    labels.push(
      e.up
        ? { x: e.x + 2.5, y: e.y, text: "↑ up" }
        : { x: e.x - 0.5 - labelWidthTiles(basename(e.roomId)) / 2, y: e.y, text: basename(e.roomId) },
    );
  }

  const up = interior.exits.find((e) => e.up);
  // The hall cell just right of the up exit; spawning there never triggers the exit itself.
  const spawn = up ? { x: up.x + 1, y: up.y } : { x: interior.hall.x + 1, y: interior.hall.y + 1 };
  const lookup: SceneLookup = {
    ...none,
    at: (x, y) => cells.get(key(x, y)) ?? null,
    chamberAt: (x, y) => {
      if (x < 0 || y < 0 || x >= grid.w || y >= grid.h) return null;
      const i = grid.roomAt[y * grid.w + x] as number; // chamber index; the hall is -1
      return i < 0 ? null : (interior.chambers[i]?.path ?? null);
    },
  };
  return { grid, lookup, entities, labels, spawn };
}

/** Level 3: one file's chamber. */
export function buildChamberView(chamber: FileChamber): SceneView {
  const grid = rasterizeChamber(chamber);
  const cells = new Map<string, CellInfo>();
  cells.set(key(chamber.door.x, chamber.door.y), { kind: "chamberExit" });
  cells.set(key(chamber.lectern.x, chamber.lectern.y), { kind: "lectern" });
  const entities: Entity[] = [{ kind: "lectern", x: chamber.lectern.x, y: chamber.lectern.y }];
  for (const c of chamber.chests) {
    cells.set(key(c.x, c.y), { kind: "chest", line: c.line, name: c.name });
    entities.push({ kind: "chest", x: c.x, y: c.y });
  }
  for (const t of chamber.traps) {
    cells.set(key(t.x, t.y), { kind: "trap", line: t.line, tag: t.tag });
    entities.push({ kind: "trap", x: t.x, y: t.y });
  }
  const labels: Label[] = [{ x: chamber.size.w / 2, y: 0, text: basename(chamber.path) }];
  return {
    grid,
    lookup: { ...none, at: (x, y) => cells.get(key(x, y)) ?? null },
    entities,
    labels,
    spawn: { ...chamber.lectern },
  };
}
