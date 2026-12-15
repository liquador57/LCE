// The explorer's picture of a repo (spec-explorer.md section 7.1). Types only.

import type { CardStats } from "../model/folderStats";

/** One folder card on the grid. */
export type Card = {
  /** The (last) folder's path; "" for the repository root. */
  id: string;
  /** The folder name, or the joined names of a compacted chain ("src/main/java"). */
  label: string;
  /** Same as id: the full path of the last folder. */
  path: string;
  /** Every folder merged into this card, top first. */
  folders: string[];
  /** Depth of the first merged folder (root 0). */
  depth: number;
  /** Grid cell of the card. */
  col: number;
  row: number;
  /** The parent card's id; null for the root. */
  parent: string | null;
  /** node_modules and friends: totals only, contents sealed. */
  collapsed: boolean;
  stats: CardStats;
};

/** An orthogonal line from a parent card to one child card, in world units (CSS px at zoom 1). */
export type Edge = { parent: string; child: string; points: [number, number][] };

export type GridLayout = {
  layoutVersion: number;
  /** Sorted by id (code-unit order), so the JSON is stable. */
  cards: Card[];
  edges: Edge[];
  cols: number;
  rows: number;
};
