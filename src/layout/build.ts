// FileTree -> GridLayout in one call: folder tree, chain compaction, grid, card stats, edges. Pure.

import type { FileTree } from "../core/types";
import { cardStats } from "../model/folderStats";
import { DEFAULT_COLLAPSED, buildFolderTree, type FolderNode } from "../model/folders";
import { compactChains } from "./compact";
import { routeEdges } from "./edges";
import { layoutGrid } from "./grid";
import type { GridLayout } from "./types";

export function buildLayout(
  tree: FileTree,
  rootName: string,
  collapsedNames: readonly string[] = DEFAULT_COLLAPSED,
): GridLayout {
  return layoutFromFolders(buildFolderTree(tree, collapsedNames, rootName));
}

/** The same, from a folder tree already built (the worker keeps the tree for folderFiles). */
export function layoutFromFolders(folders: FolderNode): GridLayout {
  const root = compactChains(folders);
  const g = layoutGrid(root, (n, childCards) => cardStats(n.node, childCards));
  // Built key by key in a fixed order so JSON.stringify is byte-stable.
  return {
    layoutVersion: g.layoutVersion,
    cards: g.cards,
    edges: routeEdges(g.cards),
    cols: g.cols,
    rows: g.rows,
  };
}
