// The keyboard map (spec-explorer.md section 10.2). Pure: tests/ui/help.test.ts checks that the help
// overlay lists exactly these keys.

import type { Command } from "./commands";

/** How far Shift+arrow pans, in screen px. */
export const PAN_STEP_PX = 80;
export const ZOOM_STEP = 1.25;

export function keyToCommand(
  e: { key: string; shiftKey: boolean },
  view: { w: number; h: number },
): Command | null {
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const arrow: Record<string, [number, number, "up" | "down" | "left" | "right"]> = {
    ArrowUp: [0, 1, "up"],
    ArrowDown: [0, -1, "down"],
    ArrowLeft: [1, 0, "left"],
    ArrowRight: [-1, 0, "right"],
  };
  const a = arrow[key];
  if (a) {
    // Shift+arrow moves the view (the content slides the other way); a plain arrow moves the selection.
    return e.shiftKey
      ? { type: "panBy", dx: a[0] * PAN_STEP_PX, dy: a[1] * PAN_STEP_PX }
      : { type: "moveSelection", dir: a[2] };
  }
  switch (key) {
    case "Enter":
      return { type: "activateSelected" };
    case "Escape":
    case "Backspace":
      return { type: "back" };
    case "/":
      return { type: "openSearch" };
    case "?":
      return { type: "openHelp" };
    case "+":
    case "=":
      return { type: "zoomAt", x: view.w / 2, y: view.h / 2, factor: ZOOM_STEP };
    case "-":
      return { type: "zoomAt", x: view.w / 2, y: view.h / 2, factor: 1 / ZOOM_STEP };
    case "0":
      return { type: "fitAll" };
    case "f":
      return { type: "focusSelected" };
    case "l":
      return { type: "toggleLegend" };
    default:
      return null;
  }
}
