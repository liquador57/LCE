// Message shapes shared by the main thread (client.ts) and the worker (worker.ts).
// Every request carries a numeric `id`; every response echoes it, so the client can
// match answers to questions even when several are in flight.

import type { Dungeon, FileNode, FileTree, RawEntry } from "../core/types";
import type { GenOptions } from "../generator/generate";
import type { FileChamber, RoomInterior } from "../generator/interior";
import type { Feature } from "../signals/signals";
import type { FileScan, ScanResults } from "../scanner/contentScan";
import type { Snapshot } from "../ui/snapshot";
import type { GridLayout } from "../layout/types";
import type { FileCategory } from "../model/fileType";
import type { OutlineSymbol } from "../outline/outline";

export type Req = { id: number } & (
  | { type: "loadGithub"; input: string }
  // A Map cannot be sent between threads as-is, so local files travel as [path, File] pairs.
  | { type: "loadLocal"; entries: RawEntry[]; files: [string, File][]; rootName: string }
  | { type: "generate"; seed: string; options?: Partial<GenOptions> }
  | { type: "roomInterior"; roomId: string }
  // The explorer's grid of folder cards (spec-explorer.md section 7). `collapsedNames` = folders shown as
  // one sealed card (default list when omitted); later requests (paths, fileDetails) follow the same list.
  | { type: "layout"; collapsedNames?: readonly string[] }
  // The direct files of a card's folders (every folder of a compacted chain), with category and tag.
  | { type: "folderFiles"; cardId: string }
  // One file's text, line and TODO scan, and symbol outline, for the details panel.
  | { type: "fileDetails"; path: string }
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
  // Snapshot export: the loaded tree, the scan results so far and (when `includeText`) file contents.
  // Local sources read the text files (up to 2 MB each, labyrinth contents skipped) until `maxBytes` (default 50 MB);
  // GitHub sources include only the files already fetched this session.
  | {
      type: "exportSnapshot";
      includeText: boolean;
      labyrinthNames?: readonly string[];
      maxBytes?: number;
    }
  // Replaces the loaded source with a parsed snapshot. From then on the worker never reads files or the network.
  | { type: "loadSnapshot"; data: Snapshot }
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
export type LayoutData = GridLayout;
export type FolderFile = FileNode & { category: FileCategory; tag: string };
/** Sorted by path. A collapsed folder lists nothing (`collapsed` says why). */
export type FolderFilesData = { files: FolderFile[]; collapsed: boolean };
export type FileDetailsData = {
  text: string;
  scan: FileScan;
  symbols: OutlineSymbol[];
  /** True when the file is binary: no text and no symbols. */
  binary?: boolean;
  /** True in a snapshot made without file contents: no text; lines and TODOs come from the saved scan. */
  unavailable?: boolean;
};
export type RoomInteriorData = { interior: RoomInterior; files: FileNode[] };
/** Sorted (comparePaths). Nothing inside a labyrinth folder, but the labyrinth folder itself is listed. */
export type PathsData = { files: string[]; dirs: string[] };
export type FileChamberData = {
  chamber: FileChamber;
  text: string;
  scan: FileScan;
  /** True when the file is binary: no text, no chests or traps. */
  binary?: boolean;
  /** True in a snapshot made without file contents: no text and no chests; lines and traps come from the saved scan. */
  unavailable?: boolean;
};
/** Features keyed by file path (labyrinths: by folder path), plus repo-wide notes such as "no tests found". */
export type FeaturesData = { features: Record<string, Feature[]>; notes: string[] };
/** Reply to `exportSnapshot`. `capped` = the size cap stopped the text reading early. */
export type SnapshotSourceData = {
  tree: FileTree;
  scan: ScanResults;
  texts: Record<string, string> | null;
  capped: boolean;
};
/** Reply to `scanPlan`: how many files and bytes the scan would read. */
export type ScanPlanData = { count: number; bytes: number };
/** Final reply to `scan`: files read and scanned / skipped as binary / that could not be read. */
export type ScanSummary = { scanned: number; skipped: number; failed: number };
