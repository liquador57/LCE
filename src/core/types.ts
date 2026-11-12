// Shared data types (spec section 4.2). Types only: no runtime code lives here.

/** Where a file tree came from. */
export type SourceRef =
  | { kind: "github"; owner: string; repo: string; sha: string; ref?: string }
  | { kind: "local"; name: string };

/** One file/folder/link as reported by a scanner, before normalization. */
export type RawEntry = {
  path: string;
  kind: "file" | "dir" | "link";
  size: number;
  modified?: number;
};

/** A normalized entry. */
export type FileNode = {
  path: string; // "src/app/main.ts": forward slashes, no leading "./"
  type: "file" | "dir" | "link";
  size: number; // bytes; 0 for dirs
  modified?: number; // ms since epoch; local sources only
  ext: string; // lowercase, no dot; "" if none
};

export type FileTree = { source: SourceRef; nodes: FileNode[]; truncated: boolean };

/**
 * How the folder map is arranged (spec-layouts.md): "procedural" is the seeded, organic map;
 * "down" and "right" are tidy trees growing top-down or left-to-right that ignore the seed.
 */
export type Layout = "procedural" | "down" | "right";

/** Rectangle in integer tile units. */
export type Rect = { x: number; y: number; w: number; h: number };

export type Room = {
  id: string; // stable: derived from the primary folder path
  folders: string[]; // primary folder + merged annex folders
  kind: "entrance" | "room" | "labyrinth";
  rect: Rect;
  parent?: string;
  doors: { x: number; y: number; to: string }[];
  fileCount: number;
  bytes: number;
};

export type Dungeon = {
  generatorVersion: number;
  seed: string;
  layout: Layout;
  rooms: Room[];
  corridors: { from: string; to: string; tiles: [number, number][] }[];
  bounds: { w: number; h: number };
};
