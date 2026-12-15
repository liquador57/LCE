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
