// The generator's front door: FileTree + seed -> Dungeon (spec 5.2).
//
//   buildFolderTree  (folders.ts)  folders with recursive totals, labyrinths collapsed
//   capRooms         (cap.ts)      one group per folder, small leaves merged until <= maxRooms
//   placeRooms       (place.ts)    sizes, positions, doors, corridors, bounds

import type { Dungeon, FileTree } from "../core/types";
import { capRooms } from "./cap";
import { DEFAULT_LABYRINTHS, buildFolderTree } from "./folders";
import { placeRooms } from "./place";

/** Stored in share links; bump whenever the same input would produce a different map. */
export const GENERATOR_VERSION = 1;

export type GenOptions = { maxRooms: number; labyrinthNames: readonly string[] };

export const DEFAULT_OPTIONS: GenOptions = { maxRooms: 400, labyrinthNames: DEFAULT_LABYRINTHS };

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
  return { generatorVersion: GENERATOR_VERSION, seed, ...placeRooms(groups, seed) };
}
