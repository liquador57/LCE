// The generator's front door: FileTree + seed -> Dungeon (spec 5.2).
//
//   buildFolderTree  (folders.ts)  folders with recursive totals, labyrinths collapsed
//   capRooms         (cap.ts)      one group per folder, small leaves merged until <= maxRooms
//   placeRooms       (place.ts)    sizes, positions, doors, corridors, bounds (a tree drawing:
//                                  seeded for "procedural", plain for "down"; "right" is
//                                  "down" transposed, below)

import type { Dungeon, FileTree, Layout } from "../core/types";
import { capRooms } from "./cap";
import { DEFAULT_LABYRINTHS, buildFolderTree } from "./folders";
import { placeRooms } from "./place";

/** Stored in share links; bump whenever the same input would produce a different map. */
// v2 (layout modes): every layout is a tree drawing whose halls keep off walls and never cross.
export const GENERATOR_VERSION = 2;

export type GenOptions = {
  maxRooms: number;
  labyrinthNames: readonly string[];
  /** How the folder map is arranged (spec-layouts.md). */
  layout: Layout;
};

export const DEFAULT_OPTIONS: GenOptions = {
  maxRooms: 400,
  labyrinthNames: DEFAULT_LABYRINTHS,
  layout: "procedural",
};

/**
 * Builds the dungeon for a file tree. Deterministic: the same (tree, seed, options)
 * always yields byte-identical JSON. `rootName` labels the entrance folder and
 * defaults to the repo name (GitHub) or the picked folder's name (local).
 */
export function generate(
  tree: FileTree,
  seed: string,
  options: Partial<GenOptions> = {},
  rootName?: string,
): Dungeon {
  const opts: GenOptions = { ...DEFAULT_OPTIONS, ...options };
  const name = rootName ?? (tree.source.kind === "github" ? tree.source.repo : tree.source.name);
  const root = buildFolderTree(tree, opts.labyrinthNames, name);
  const groups = capRooms(root, opts.maxRooms);
  const placed = placeRooms(groups, seed, opts.layout === "procedural" ? "procedural" : "down");
  const { rooms, corridors, bounds } = opts.layout === "right" ? transpose(placed) : placed;
  // Built key by key in a fixed order so JSON.stringify is byte-stable.
  return {
    generatorVersion: GENERATOR_VERSION,
    seed,
    layout: opts.layout,
    rooms,
    corridors,
    bounds,
  };
}

/**
 * The "right" layout: the top-down tree mirrored across its diagonal (x <-> y), so the root
 * is on the left and depth grows to the right. Rooms, doors and halls swap their axes.
 */
function transpose(p: ReturnType<typeof placeRooms>): ReturnType<typeof placeRooms> {
  return {
    rooms: p.rooms.map((r) => ({
      ...r,
      rect: { x: r.rect.y, y: r.rect.x, w: r.rect.h, h: r.rect.w },
      doors: r.doors.map((d) => ({ x: d.y, y: d.x, to: d.to })),
    })),
    corridors: p.corridors.map((c) => ({
      from: c.from,
      to: c.to,
      tiles: c.tiles.map(([x, y]) => [y, x] as [number, number]),
    })),
    bounds: { w: p.bounds.h, h: p.bounds.w },
  };
}
