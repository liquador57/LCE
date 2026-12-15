// Message shapes shared by the main thread (client.ts) and the worker (worker.ts).
// Every request carries a numeric `id`; every response echoes it, so the client can
// match answers to questions even when several are in flight.

import type { FileNode, FileTree, RawEntry, SourceRef } from "../core/types";
import type { GridLayout } from "../layout/types";
import type { FileCategory } from "../model/fileType";
import type { OutlineSymbol } from "../outline/outline";
import type { FileScan, ScanResults } from "../scanner/contentScan";
import type { Snapshot } from "../ui/snapshot";

export type Req = { id: number } & (
  | { type: "loadGithub"; input: string }
  // A Map cannot be sent between threads as-is, so local files travel as [path, File] pairs.
  | { type: "loadLocal"; entries: RawEntry[]; files: [string, File][]; rootName: string }
  // The explorer's grid of folder cards (spec-explorer.md section 7). `collapsedNames` = folders shown as
  // one sealed card (default list when omitted); later requests (paths, fileDetails) follow the same list.
  | { type: "layout"; collapsedNames?: readonly string[] }
  // The direct files of a card's folders (every folder of a compacted chain), with category and tag.
  | { type: "folderFiles"; cardId: string }
  // One file's text, line and TODO scan, and symbol outline, for the details panel.
  | { type: "fileDetails"; path: string }
  // Every searchable file and folder path (for the fuzzy search overlay).
  | { type: "paths" }
  // Snapshot export: the loaded tree, the line/TODO results of the files opened so far and (when
  // `includeText`) file contents. Local sources read the text files (up to 2 MB each, collapsed folders
  // skipped) until `maxBytes` (default 50 MB); GitHub sources include only the files already fetched.
  | {
      type: "exportSnapshot";
      includeText: boolean;
      collapsedNames?: readonly string[];
      maxBytes?: number;
    }
  // Replaces the loaded source with a parsed snapshot. From then on the worker never reads files or the network.
  | { type: "loadSnapshot"; data: Snapshot }
  // Aborts the in-flight request whose id is `target`.
  | { type: "cancel"; target: number }
);

export type ProgressStage = "resolve" | "tree" | "build";

export type Res = { id: number } & (
  | { type: "ok"; data: unknown }
  | { type: "error"; code: string; message: string; resetAt?: number }
  | { type: "progress"; stage: ProgressStage }
);

// Typed payloads of the `ok` replies (the wire type above says `unknown`).
export type LoadSummary = {
  fileCount: number;
  folderCount: number;
  truncated: boolean;
  source: SourceRef;
};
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
  /** True in a snapshot made without file contents: no text; lines and TODOs come from the saved results. */
  unavailable?: boolean;
};
/** Sorted (comparePaths). Nothing inside a collapsed folder, but the collapsed folder itself is listed. */
export type PathsData = { files: string[]; dirs: string[] };
/** Reply to `exportSnapshot`. `capped` = the size cap stopped the text reading early. */
export type SnapshotSourceData = {
  tree: FileTree;
  scan: ScanResults;
  texts: Record<string, string> | null;
  capped: boolean;
};
