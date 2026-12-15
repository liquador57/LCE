// Gestures -> what the page does (spec-explorer.md sections 4.4 and 11). Pure.
//
// Over the map, gestures become the same Commands the mouse produces. Anywhere else (a toolbar button,
// a file in the list, a search result) a tap becomes a real click on that element, so every control a
// mouse can reach, a hand can reach too.

import type { Command } from "../input/commands";
import type { CursorMode, GestureEvent } from "./gestures";

/** What is under a viewport point: the map (with canvas-local coordinates), a control, or nothing. */
export type Target = { kind: "map"; x: number; y: number } | { kind: "control" } | { kind: "none" };

export type HandAction =
  | { type: "command"; cmd: Command }
  /** Click the element at this viewport point. */
  | { type: "click"; x: number; y: number }
  | { type: "cursor"; x: number; y: number; mode: CursorMode; progress: number }
  | { type: "hideCursor" };

/** `at` says what is under a viewport point; `toMap` turns a viewport point into canvas coordinates. */
export function gestureActions(
  e: GestureEvent,
  at: (x: number, y: number) => Target,
  toMap: (x: number, y: number) => { x: number; y: number },
): HandAction[] {
  switch (e.type) {
    case "cursor": {
      const out: HandAction[] = [
        { type: "cursor", x: e.x, y: e.y, mode: e.mode, progress: e.progress ?? 0 },
      ];
      const t = at(e.x, e.y);
      out.push(
        t.kind === "map"
          ? { type: "command", cmd: { type: "hover", x: t.x, y: t.y } }
          : { type: "command", cmd: { type: "unhover" } },
      );
      return out;
    }
    case "cursorHidden":
      return [{ type: "hideCursor" }, { type: "command", cmd: { type: "unhover" } }];
    case "tap": {
      const t = at(e.x, e.y);
      if (t.kind === "map") return [{ type: "command", cmd: { type: "activate", x: t.x, y: t.y } }];
      if (t.kind === "control") return [{ type: "click", x: e.x, y: e.y }];
      return [];
    }
    case "dragStart":
    case "dragEnd":
      return [];
    case "dragMove":
      // The content follows the hand, like a mouse drag.
      return [{ type: "command", cmd: { type: "panBy", dx: e.dx, dy: e.dy } }];
    case "zoom": {
      const p = toMap(e.cx, e.cy);
      return [{ type: "command", cmd: { type: "zoomAt", x: p.x, y: p.y, factor: e.factor } }];
    }
    case "back":
      return [{ type: "command", cmd: { type: "back" } }];
  }
}

/** The one-line hint under the map (spec section 4.8). */
export function hintFor(state: {
  mode: CursorMode | "hidden";
  overCard: boolean;
  overControl: boolean;
}): string {
  switch (state.mode) {
    case "hidden":
      return "Raise your hand in front of the camera";
    case "frozen":
      return "Cursor paused · point to move it again";
    case "palmHold":
      return "Keep your palm open to go back";
    case "zoom":
      return "Spread or close your hands to zoom";
    case "pinch":
      return "Move to drag the map · open your fingers to let go";
    case "point":
      if (state.overControl) return "Pinch to press";
      if (state.overCard) return "Pinch to select · pinch again to show its files";
      return "Point at a folder · pinch and move to drag · open palm to go back";
  }
}
