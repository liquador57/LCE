// What the help overlay (opened with ?) lists. Pure data, so a test can check it against keyToCommand
// (src/input/keyboard.ts): every key the explorer reacts to must be listed here, and nothing else.

export type HelpRow = {
  /** KeyboardEvent.key values; "Shift+X" means X with Shift held. */
  keys: string[];
  does: string;
};

export const HELP_ROWS: readonly HelpRow[] = [
  {
    keys: ["ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"],
    does: "Select the nearest folder that way",
  },
  { keys: ["Enter"], does: "Show the selected folder's files" },
  {
    keys: ["Escape", "Backspace"],
    does: "Back: close the file, then the file list, then deselect",
  },
  {
    keys: ["Shift+ArrowUp", "Shift+ArrowLeft", "Shift+ArrowDown", "Shift+ArrowRight"],
    does: "Move the view (dragging works too)",
  },
  { keys: ["+", "=", "-"], does: "Zoom in / out (the mouse wheel works too)" },
  { keys: ["0"], does: "Show the whole repository" },
  { keys: ["f"], does: "Zoom to the selected folder" },
  { keys: ["/"], does: "Search files and folders (type:ts limits it to a file type)" },
  { keys: ["l"], does: "Show or hide the file-type legend and filter" },
  { keys: ["?"], does: "Show or hide this help" },
];

/** The camera gestures, shown in the help when hand tracking is available (spec section 4.4). */
export const HAND_ROWS: readonly { gesture: string; does: string }[] = [
  { gesture: "Point with your index finger", does: "Move the cursor" },
  { gesture: "Pinch (thumb and index finger)", does: "Select; pinch again to show its files" },
  { gesture: "Pinch and move", does: "Move the view" },
  { gesture: "Pinch with both hands, then spread or close", does: "Zoom" },
  { gesture: "Hold an open palm", does: "Back" },
  { gesture: "Make a fist", does: "Freeze the cursor while you move your hand" },
];

const LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Backspace: "Backspace",
  Enter: "Enter",
};

/** How a key is shown on a keycap. */
export function keyLabel(key: string): string {
  if (key.startsWith("Shift+")) return `Shift ${keyLabel(key.slice(6))}`;
  return LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}
