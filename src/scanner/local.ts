import type { RawEntry } from "../core/types";

/** Path (relative to the chosen folder) -> File, so contents can be read later. */
export type LocalFiles = Map<string, File>;

export type LocalResult = {
  entries: RawEntry[];
  files: LocalFiles;
  /** Entries we could not read (permission denied, vanished mid-scan, ...). */
  skipped: number;
};
export type LocalResultWithRoot = LocalResult & { rootName: string };

// Minimal shapes of the File System Access API handles. TypeScript's DOM typings
// don't always include `values()`, and declaring only what we use lets tests pass
// simple fake objects.
export interface FileHandleLike {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
}
export interface DirHandleLike {
  kind: "directory";
  name: string;
  values(): AsyncIterable<DirHandleLike | FileHandleLike>;
}

/**
 * Walks a directory handle. Iterative (explicit stack) so a 2,000-level-deep
 * folder chain cannot overflow the call stack. Paths exclude the root's own name.
 */
export async function readDirectoryHandle(root: DirHandleLike): Promise<LocalResult> {
  const entries: RawEntry[] = [];
  const files: LocalFiles = new Map();
  let skipped = 0;
  const stack: Array<{ dir: DirHandleLike; prefix: string }> = [{ dir: root, prefix: "" }];

  while (stack.length > 0) {
    const { dir, prefix } = stack.pop() as { dir: DirHandleLike; prefix: string };
    try {
      for await (const child of dir.values()) {
        const path = prefix + child.name;
        if (child.kind === "directory") {
          entries.push({ path, kind: "dir", size: 0 });
          stack.push({ dir: child, prefix: path + "/" });
        } else {
          try {
            const file = await child.getFile();
            entries.push({ path, kind: "file", size: file.size, modified: file.lastModified });
            files.set(path, file);
          } catch {
            skipped++;
          }
        }
      }
    } catch {
      // Listing this folder failed; keep what we have and move on.
      skipped++;
    }
  }
  return { entries, files, skipped };
}

/**
 * Reads the File list from <input webkitdirectory> or a drop. `webkitRelativePath`
 * looks like "myrepo/src/a.ts"; the first segment is the folder name, which we strip.
 */
export function readFileList(list: Iterable<File>): LocalResultWithRoot {
  const entries: RawEntry[] = [];
  const files: LocalFiles = new Map();
  const dirs = new Set<string>();
  let rootName = "";

  for (const file of list) {
    const rel = file.webkitRelativePath || file.name;
    const parts = rel.split("/");
    let path = rel;
    if (file.webkitRelativePath && parts.length > 1) {
      if (rootName === "") rootName = parts[0] as string;
      path = parts.slice(1).join("/");
    }
    // Emit every parent folder explicitly (normalize would add them anyway).
    const segs = path.split("/");
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join("/"));
    entries.push({ path, kind: "file", size: file.size, modified: file.lastModified });
    files.set(path, file);
  }
  for (const d of dirs) entries.push({ path: d, kind: "dir", size: 0 });
  return { entries, files, rootName, skipped: 0 };
}

// Legacy (webkit) directory-entry shapes, typed locally for the same reason as above.
interface LegacyEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
}
interface LegacyFileEntry extends LegacyEntry {
  file(ok: (f: File) => void, fail: (e: unknown) => void): void;
}
interface LegacyDirEntry extends LegacyEntry {
  createReader(): { readEntries(ok: (b: LegacyEntry[]) => void, fail: (e: unknown) => void): void };
}

/** Reads every child of a legacy directory entry (readEntries returns batches). */
async function legacyChildren(dir: LegacyDirEntry): Promise<LegacyEntry[]> {
  const reader = dir.createReader();
  const all: LegacyEntry[] = [];
  for (;;) {
    const batch = await new Promise<LegacyEntry[]>((ok, fail) => reader.readEntries(ok, fail));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function readLegacyEntry(root: LegacyDirEntry): Promise<LocalResult> {
  const entries: RawEntry[] = [];
  const files: LocalFiles = new Map();
  let skipped = 0;
  const stack: Array<{ dir: LegacyDirEntry; prefix: string }> = [{ dir: root, prefix: "" }];
  while (stack.length > 0) {
    const { dir, prefix } = stack.pop() as { dir: LegacyDirEntry; prefix: string };
    let children: LegacyEntry[];
    try {
      children = await legacyChildren(dir);
    } catch {
      skipped++;
      continue;
    }
    for (const child of children) {
      const path = prefix + child.name;
      if (child.isDirectory) {
        entries.push({ path, kind: "dir", size: 0 });
        stack.push({ dir: child as LegacyDirEntry, prefix: path + "/" });
      } else if (child.isFile) {
        try {
          const file = await new Promise<File>((ok, fail) => (child as LegacyFileEntry).file(ok, fail));
          entries.push({ path, kind: "file", size: file.size, modified: file.lastModified });
          files.set(path, file);
        } catch {
          skipped++;
        }
      }
    }
  }
  return { entries, files, skipped };
}

/**
 * Handles a drag-and-drop. Prefers the modern handle API, falls back to the legacy
 * webkitGetAsEntry. Only the first dropped item is used, and it must be a folder.
 * Browser-only: covered by the e2e smoke test rather than unit tests.
 */
export async function readDataTransfer(dt: DataTransfer): Promise<LocalResultWithRoot> {
  const empty: LocalResultWithRoot = { entries: [], files: new Map(), rootName: "", skipped: 0 };
  const item = dt.items[0];
  if (!item) return empty;

  const withHandle = item as DataTransferItem & {
    getAsFileSystemHandle?: () => Promise<DirHandleLike | FileHandleLike | null>;
  };
  if (typeof withHandle.getAsFileSystemHandle === "function") {
    const handle = await withHandle.getAsFileSystemHandle();
    if (handle && handle.kind === "directory") {
      return { ...(await readDirectoryHandle(handle)), rootName: handle.name };
    }
    return empty;
  }

  const entry = item.webkitGetAsEntry() as LegacyEntry | null;
  if (entry && entry.isDirectory) {
    return { ...(await readLegacyEntry(entry as LegacyDirEntry)), rootName: entry.name };
  }
  return empty;
}
