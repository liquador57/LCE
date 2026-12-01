// What the help overlay (opened with ?) lists. Pure data, so a test can check it against keyCommand
// in explorer.ts: every key the explorer reacts to must be listed here, and nothing else.

export type HelpRow = {
  /** KeyboardEvent.key values (the same names keyCommand switches on). */
  keys: string[];
  does: string;
};

export const HELP_ROWS: readonly HelpRow[] = [
  {
    keys: ["w", "a", "s", "d", "ArrowUp", "ArrowLeft", "ArrowDown", "ArrowRight"],
    does: "Walk (hold to keep walking)",
  },
  { keys: ["Enter", "e"], does: "Go through a door, open a file, read code" },
  { keys: ["Escape", "Backspace"], does: "Go back up one level" },
  { keys: ["/"], does: "Search files and folders" },
  { keys: ["+", "=", "-"], does: "Zoom in / out (the mouse wheel works too)" },
  { keys: ["m"], does: "Show or hide the minimap" },
  { keys: ["l"], does: "Show or hide the legend" },
  { keys: ["f"], does: "Turn fog of war on or off" },
  { keys: ["v"], does: "Switch layout: procedural / direct ↓ / direct →" },
  { keys: ["3"], does: "Switch the 3D view on or off" },
  { keys: ["0"], does: "3D view: look straight down again" },
  { keys: ["?"], does: "Show or hide this help" },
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
  return LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}
