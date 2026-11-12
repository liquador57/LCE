import { comparePaths, dirname, extOf } from "../core/paths";
import type { FileNode, FileTree, RawEntry, SourceRef } from "../core/types";

/** Backslashes to slashes, then drop leading "./" and "/" (repeatedly) and trailing "/". */
function cleanPath(raw: string): string {
  let p = raw.replace(/\\/g, "/");
  for (;;) {
    if (p.startsWith("./")) p = p.slice(2);
    else if (p.startsWith("/")) p = p.slice(1);
    else break;
  }
  while (p.endsWith("/")) p = p.slice(0, -1);
  return p;
}

/**
 * Turns raw scanner entries into a deterministic FileTree: clean paths, deduped
 * (first occurrence wins), missing parent folders added, sorted by code-unit order.
 * Iterative on purpose: repos can nest thousands of levels deep.
 */
export function normalize(
  entries: readonly RawEntry[],
  source: SourceRef,
  truncated = false,
): FileTree {
  const byPath = new Map<string, FileNode>();

  const addDir = (path: string): void => {
    byPath.set(path, { path, type: "dir", size: 0, ext: "" });
  };

  for (const e of entries) {
    const path = cleanPath(e.path);
    if (path === "" || byPath.has(path)) continue;
    const node: FileNode = {
      path,
      type: e.kind,
      size: e.kind === "dir" ? 0 : e.size,
      ext: e.kind === "dir" ? "" : extOf(path),
    };
    if (e.modified !== undefined) node.modified = e.modified;
    byPath.set(path, node);
  }

  // Add missing ancestors. Walking up stops at the first ancestor already present,
  // since that ancestor's own parents were handled when it was added.
  for (const path of [...byPath.keys()]) {
    let parent = dirname(path);
    while (parent !== "" && !byPath.has(parent)) {
      addDir(parent);
      parent = dirname(parent);
    }
  }

  const nodes = [...byPath.values()].sort((a, b) => comparePaths(a.path, b.path));
  return { source, nodes, truncated };
}
