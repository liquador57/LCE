import { basename, dirname } from "../core/paths";
import type { FileNode, FileTree } from "../core/types";
import { DEFAULT_LABYRINTHS } from "../core/labyrinths";

export { DEFAULT_LABYRINTHS };

/** A folder with recursive totals. A labyrinth keeps its totals but hides its contents. */
export type FolderNode = {
  path: string; // "" for the root
  name: string;
  files: FileNode[]; // direct files only (empty for labyrinths)
  children: FolderNode[];
  fileCount: number; // recursive; counts files and links, not directories
  bytes: number; // recursive
  labyrinth: boolean;
};

/**
 * Builds the folder tree from a FileTree whose nodes are already sorted by path
 * (normalize guarantees this), so a parent always appears before its children and
 * children/files end up sorted without any extra sorting.
 *
 * Fully iterative: repos can nest thousands of levels deep.
 */
export function buildFolderTree(
  tree: FileTree,
  labyrinthNames: readonly string[],
  rootName: string,
): FolderNode {
  const root: FolderNode = {
    path: "",
    name: rootName,
    files: [],
    children: [],
    fileCount: 0,
    bytes: 0,
    labyrinth: false,
  };
  // Which FolderNode "owns" each folder path. A folder inside a labyrinth maps to
  // that labyrinth, so everything beneath it is folded into the labyrinth's totals.
  const owner = new Map<string, FolderNode>([["", root]]);
  // Creation order = parents before children; reversed later to roll totals upward.
  const created: { node: FolderNode; parent: FolderNode }[] = [];
  const names = new Set(labyrinthNames);

  for (const n of tree.nodes) {
    const parent = owner.get(dirname(n.path)) ?? root;
    if (n.type === "dir") {
      if (parent.labyrinth) {
        owner.set(n.path, parent); // absorbed
        continue;
      }
      const name = basename(n.path);
      const node: FolderNode = {
        path: n.path,
        name,
        files: [],
        children: [],
        fileCount: 0,
        bytes: 0,
        labyrinth: names.has(name),
      };
      parent.children.push(node);
      owner.set(n.path, node);
      created.push({ node, parent });
    } else {
      if (!parent.labyrinth) parent.files.push(n);
      parent.fileCount += 1;
      parent.bytes += n.size;
    }
  }

  // Roll totals up: children are always created after their parent, so walking the
  // list backwards finishes every child before its parent is added to the grandparent.
  for (let i = created.length - 1; i >= 0; i--) {
    const { node, parent } = created[i] as { node: FolderNode; parent: FolderNode };
    parent.fileCount += node.fileCount;
    parent.bytes += node.bytes;
  }
  return root;
}
