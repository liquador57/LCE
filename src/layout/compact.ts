// Chain compaction (spec-explorer.md section 7.3): a folder with no files and exactly one subfolder is
// merged with that subfolder into one card labelled with the joined path ("src/main/java"), like compact
// folders in code editors. Pure and iterative (repos can nest thousands of levels deep).

import type { FolderNode } from "../model/folders";

export type CompactNode = {
  /** The LAST folder's path ("" for the root): the card's id. */
  id: string;
  /** Joined names of the merged folders, e.g. "main/java/com". The root's label is its name. */
  label: string;
  /** Every merged folder's path, top first. */
  folders: string[];
  /** The last folder: its files, children and totals are the card's. */
  node: FolderNode;
  children: CompactNode[];
  /** Depth of the first merged folder (the root is 0). */
  depth: number;
};

/** True when `f` merges with its only child. */
function mergesDown(f: FolderNode, isRoot: boolean): boolean {
  if (isRoot || f.collapsed || f.files.length > 0 || f.children.length !== 1) return false;
  return !(f.children[0] as FolderNode).collapsed; // a collapsed folder ends a chain
}

/** Follows a chain from `start` and returns its card (children filled in later). */
function chainFrom(start: FolderNode, depth: number, isRoot: boolean): CompactNode {
  const folders = [start.path];
  const names = [start.name];
  let f = start;
  while (mergesDown(f, isRoot && f === start)) {
    f = f.children[0] as FolderNode;
    folders.push(f.path);
    names.push(f.name);
  }
  return { id: f.path, label: names.join("/"), folders, node: f, children: [], depth };
}

export function compactChains(root: FolderNode): CompactNode {
  const top = chainFrom(root, 0, true);
  const stack: CompactNode[] = [top];
  while (stack.length > 0) {
    const c = stack.pop() as CompactNode;
    for (const child of c.node.children) {
      const cc = chainFrom(child, c.depth + c.folders.length, false);
      c.children.push(cc);
      stack.push(cc);
    }
  }
  return top;
}
