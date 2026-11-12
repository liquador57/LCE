// Message shapes shared by the main thread (client.ts) and the worker (worker.ts).
// Every request carries a numeric `id`; every response echoes it, so the client can
// match answers to questions even when several are in flight.

import type { Dungeon, FileNode, RawEntry } from "../core/types";
import type { GenOptions } from "../generator/generate";
import type { FileChamber, RoomInterior } from "../generator/interior";
import type { Feature } from "../signals/signals";
import type { FileScan, ScanResults } from "../scanner/contentScan";

export type Req = { id: number } & (
  | { type: "loadGithub"; input: string }
  // A Map cannot be sent between threads as-is, so local files travel as [path, File] pairs.
  | { type: "loadLocal"; entries: RawEntry[]; files: [string, File][]; rootName: string }
  | { type: "generate"; seed: string; options?: Partial<GenOptions> }
  | { type: "roomInterior"; roomId: string }
  | { type: "fileChamber"; path: string }
  // Every searchable file and folder path (for the fuzzy search overlay).
  | { type: "paths" }
  // Signals for the current tree and scan; `now` is passed in so the computation stays deterministic.
  // `labyrinthNames` must match the list given to `generate` (default list when omitted).
  | { type: "features"; now: number; labyrinthNames?: readonly string[] }
  // Reads files for TODO tags and posts `scanUpdate` batches. Local sources: every text file up to 2 MB
  // (pass Infinity for the limits); GitHub: at most maxFiles / maxBytes, 6 downloads at a time.
  // `labyrinthNames` must match the list given to `generate`.
  | { type: "scan"; maxFiles: number; maxBytes: number; labyrinthNames?: readonly string[] }
  // What `scan` with the same arguments would read (for the "Scan up to N files?" prompt).
  | { type: "scanPlan"; maxFiles: number; maxBytes: number; labyrinthNames?: readonly string[] }
  // Aborts the in-flight request whose id is `target`.
  | { type: "cancel"; target: number }
);

export type ProgressStage = "resolve" | "tree" | "build" | "scan";

export type Res = { id: number } & (
  | { type: "ok"; data: unknown }
  | { type: "error"; code: string; message: string; resetAt?: number }
  | { type: "progress"; stage: ProgressStage; done?: number; total?: number }
  | { type: "scanUpdate"; results: ScanResults }
);

// Typed payloads of the `ok` replies (the wire type above says `unknown`).
export type LoadSummary = {
  fileCount: number;
  folderCount: number;
  truncated: boolean;
  source: import("../core/types").SourceRef;
};
export type GenerateData = Dungeon;
export type RoomInteriorData = { interior: RoomInterior; files: FileNode[] };
/** Sorted (comparePaths). Nothing inside a labyrinth folder, but the labyrinth folder itself is listed. */
export type PathsData = { files: string[]; dirs: string[] };
export type FileChamberData = {
  chamber: FileChamber;
  text: string;
  scan: FileScan;
  /** True when the file is binary: no text, no chests or traps. */
  binary?: boolean;
};
/** Features keyed by file path (labyrinths: by folder path), plus repo-wide notes such as "no tests found". */
export type FeaturesData = { features: Record<string, Feature[]>; notes: string[] };
/** Reply to `scanPlan`: how many files and bytes the scan would read. */
export type ScanPlanData = { count: number; bytes: number };
/** Final reply to `scan`: files read and scanned / skipped as binary / that could not be read. */
export type ScanSummary = { scanned: number; skipped: number; failed: number };
