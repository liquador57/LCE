// Builds, for each of the three levels, everything the explorer and the renderer need:
// the tile grid, the SceneLookup the state machine asks questions of, the glyphs (entities),
// the text labels, and where the player starts. Pure (no DOM, no canvas): it only reads
// generator output, so it is unit tested.

import { basename, dirname } from "../core/paths";
import { ownGet } from "../core/records";
import type { Dungeon } from "../core/types";
import type { FileChamber, RoomInterior } from "../generator/interior";
import type { Feature } from "../signals/signals";
import {
  rasterizeChamber,
  rasterizeDungeon,
  rasterizeInterior,
  type TileGrid,
} from "../render/raster";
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

/** What a feature looks like on the map. Cobwebs are drawn with the ghost glyph. */
export function featureEntity(f: Feature, x: number, y: number): Entity {
  switch (f.kind) {
    case "boss":
      return { kind: "boss", x, y, tier: f.tier };
    case "cobweb":
      return { kind: "ghost", x, y };
    default:
      return { kind: f.kind, x, y };
  }
}

/** Lower = more important when a room badge can show only one glyph: boss 1 > 2 > 3 > monster > trap > glow > cobweb. */
function badgeRank(f: Feature): number {
  switch (f.kind) {
    case "boss":
      return f.tier - 1;
    case "monster":
      return 3;
    case "trap":
      return 4;
    case "glow":
      return 5;
    case "cobweb":
      return 6;
    case "labyrinth":
      return 99; // never a badge: labyrinth rooms already draw their own glyph
  }
}

/** The single most important feature of a list (or null when none can be shown as a badge). */
export function strongestFeature(fs: readonly Feature[]): Feature | null {
  let best: Feature | null = null;
  for (const f of fs)
    if (f.kind !== "labyrinth" && (best === null || badgeRank(f) < badgeRank(best))) best = f;
  return best;
}

/** The no-answer lookup used for the questions a level never asks. */
const none = { at: (): null => null, chamberAt: (): null => null, roomAt: (): null => null };

/**
 * The room badges of the overview: each file's features go to the room that owns its folder (annex
 * folders included), and a room shows one glyph, the strongest among its files. Split out so a running
 * scan can refresh the badges without rebuilding the map.
 */
export function overviewBadges(dungeon: Dungeon, features: Record<string, Feature[]>): Entity[] {
  const entities: Entity[] = [];
  const roomOfFolder = new Map<string, number>();
  dungeon.rooms.forEach((room, i) => {
    for (const folder of room.folders) roomOfFolder.set(folder, i);
  });
  const best = new Map<number, Feature>();
  for (const [path, fs] of Object.entries(features)) {
    const i = roomOfFolder.get(dirname(path));
    const f = strongestFeature(fs);
    if (i === undefined || f === null) continue;
    const prev = best.get(i);
    if (prev === undefined || badgeRank(f) < badgeRank(prev)) best.set(i, f);
  }
  for (const [i, f] of best) {
    const room = dungeon.rooms[i];
    if (!room || room.kind === "labyrinth") continue;
    entities.push(featureEntity(f, room.rect.x + 1, room.rect.y + 1)); // top-left floor cell (rect includes the wall ring)
  }
  return entities;
}

/**
 * Level 1. Labels sit above each room; labyrinths get a maze glyph. A room that holds files with
 * signals shows one badge (the strongest signal among its files) on its top-left floor cell.
 */
export function buildOverviewView(
  dungeon: Dungeon,
  repoName: string,
  features: Record<string, Feature[]> = {},
): SceneView {
  const grid = rasterizeDungeon(dungeon);
  const labels: Label[] = [];
  const entities: Entity[] = [];
  const infos: RoomInfo[] = dungeon.rooms.map((room) => {
    const { x, y, w, h } = room.rect;
    const folder = room.folders[0] ?? room.id;
    const text =
      room.kind === "entrance"
        ? repoName
        : room.kind === "labyrinth"
          ? `${basename(folder)} (labyrinth)`
          : basename(folder);
    labels.push({ x: x + Math.floor(w / 2) + 0.5, y, text }); // centered above the room's top wall
    const center = { x: x + Math.floor(w / 2), y: y + Math.floor(h / 2) };
    if (room.kind === "labyrinth") entities.push({ kind: "labyrinth", x: center.x, y: center.y });
    return { roomId: room.id, folder, labyrinth: room.kind === "labyrinth", center };
  });

  entities.push(...overviewBadges(dungeon, features));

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

/** Level 2: a room's hall with its chambers. Each chamber shows up to two signal glyphs on its floor. */
export function buildInteriorView(
  interior: RoomInterior,
  features: Record<string, Feature[]> = {},
): SceneView {
  const grid = rasterizeInterior(interior);
  const cells = new Map<string, CellInfo>();
  for (const c of interior.chambers)
    cells.set(key(c.door.x, c.door.y), { kind: "chamberDoor", path: c.path });
  for (const e of interior.exits)
    cells.set(key(e.x, e.y), { kind: "exit", roomId: e.roomId, up: e.up });

  const labels: Label[] = interior.chambers.map((c) => ({
    x: c.rect.x + c.rect.w / 2,
    y: c.rect.y,
    text: basename(c.path),
  }));
  const entities: Entity[] = [];
  for (const c of interior.chambers) {
    const { x, y, w, h } = c.rect;
    // The floor row farthest from the door, so glyphs never sit in the doorway.
    const row = c.door.y === y ? y + h - 2 : y + 1;
    (ownGet(features, c.path) ?? [])
      .slice(0, Math.min(2, w - 2)) // a 3x3 chamber has a one-cell floor
      .forEach((f, i) => entities.push(featureEntity(f, x + 1 + i, row)));
  }
  for (const e of interior.exits) {
    entities.push({ kind: "exit", x: e.x, y: e.y });
    // The up exit is on the hall's left wall and child exits on the right wall: nudge each label inward.
    labels.push(
      e.up
        ? { x: e.x + 2.5, y: e.y, text: "↑ up" }
        : {
            x: e.x - 0.5 - labelWidthTiles(basename(e.roomId)) / 2,
            y: e.y,
            text: basename(e.roomId),
          },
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

/**
 * Level 3: one file's chamber. Traps come from the chamber itself; the file's strongest other
 * signal (boss, monster, glow, cobweb) is drawn in a free floor corner, top-right first.
 */
export function buildChamberView(
  chamber: FileChamber,
  features: readonly Feature[] = [],
): SceneView {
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
  const signal = strongestFeature(features.filter((f) => f.kind !== "trap"));
  if (signal) {
    const last = chamber.size.w - 2; // floor cells run 1..size-2
    const corners = [
      [last, 1],
      [1, 1],
      [last, last],
      [1, last],
    ] as const;
    const corner = corners.find(([x, y]) => !cells.has(key(x, y)));
    if (corner) entities.push(featureEntity(signal, corner[0], corner[1]));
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
