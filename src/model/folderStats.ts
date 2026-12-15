// What a folder card shows about its files (spec-explorer.md section 10.1). Pure.

import { CATEGORY_ORDER, categorize, type FileCategory } from "./fileType";
import type { FolderNode } from "./folders";

export type CardStats = {
  /** The folder's own files (none for a collapsed folder: its contents are not listed). */
  directFiles: number;
  /** Child cards. */
  subfolders: number;
  /** Recursive, like FolderNode.fileCount and bytes. */
  totalFiles: number;
  totalBytes: number;
  /** Direct files per category, most first; ties in CATEGORY_ORDER. Categories with no files are left out. */
  byCategory: [FileCategory, number][];
};

const ORDER = new Map(CATEGORY_ORDER.map((c, i) => [c, i]));

/** Stats for the card of `f` (the last folder of a compacted chain), which has `childCards` children. */
export function cardStats(f: FolderNode, childCards: number): CardStats {
  const counts = new Map<FileCategory, number>();
  if (!f.collapsed) {
    for (const file of f.files) {
      const c = categorize(file.path, file.ext);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  const byCategory = [...counts].sort(
    (a, b) => b[1] - a[1] || (ORDER.get(a[0]) as number) - (ORDER.get(b[0]) as number),
  );
  return {
    directFiles: f.collapsed ? 0 : f.files.length,
    subfolders: childCards,
    totalFiles: f.fileCount,
    totalBytes: f.bytes,
    byCategory,
  };
}
