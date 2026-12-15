// Every input source (mouse, keyboard, touch, hands) produces these commands; view/state.ts handles them
// (spec-explorer.md section 11). Positions are screen px relative to the map canvas.

import type { Direction } from "../layout/hit";
import type { FileCategory } from "../model/fileType";

export type Command =
  | { type: "hover"; x: number; y: number }
  | { type: "unhover" }
  /** Click, tap or pinch tap at a point on the map. */
  | { type: "activate"; x: number; y: number }
  /** Enter: open the selected folder's file list. */
  | { type: "activateSelected" }
  | { type: "panBy"; dx: number; dy: number }
  | { type: "zoomAt"; x: number; y: number; factor: number }
  | { type: "fitAll" }
  | { type: "focusSelected" }
  | { type: "moveSelection"; dir: Direction }
  /** Select a card by id (search result, accessible list); `focus` also zooms to it. */
  | { type: "selectCard"; id: string; focus?: boolean }
  | { type: "openFile"; path: string }
  | { type: "back" }
  | { type: "toggleType"; category: FileCategory }
  | { type: "clearFilter" }
  | { type: "openSearch" }
  | { type: "openHelp" }
  | { type: "toggleLegend" };
