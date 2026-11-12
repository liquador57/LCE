// The pure (no DOM) half of the side panels: size formatting, breadcrumb segments, how much
// of a file the code view shows, and what the details panel says about a folder / file / labyrinth.
// Kept apart from panels.ts so it can be unit tested without a browser.

import { basename } from "../core/paths";
import type { EntityKind } from "../render/glyphs";
import type { Level } from "./explorer";

/** The code view renders at most this many lines (a huge file would freeze the page). */
export const CODE_LINE_LIMIT = 5000;

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 0 -> "0 B", 1536 -> "1.5 KB". Bytes are shown whole, larger units with one decimal. */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Compare the ROUNDED value so 1048575 B reads "1.0 MB" instead of "1024.0 KB".
  while (unit < UNITS.length - 1 && Math.round(value * 10) / 10 >= 1024) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${UNITS[unit]}`;
}

export type BreadcrumbSegment = {
  label: string;
  /** Index into the list of levels (0 = overview). Clicking jumps back up to that level. */
  depth: number;
};

/** The label for the root folder when it has to be named on its own. */
export const ROOT_FOLDER_LABEL = "(root folder)";

/** One segment per level from the overview down to the current one. */
export function breadcrumbSegments(repoName: string, levels: readonly Level[]): BreadcrumbSegment[] {
  return levels.map((level, depth) => {
    if (level.kind === "overview") return { label: repoName, depth };
    if (level.kind === "room") return { label: level.roomId === "" ? ROOT_FOLDER_LABEL : level.roomId, depth };
    return { label: basename(level.path), depth };
  });
}

export type CodeSlice = { lines: string[]; total: number; truncated: boolean };

/** Splits file text into lines (LF or CRLF) and keeps the first CODE_LINE_LIMIT of them. */
export function sliceCode(text: string): CodeSlice {
  if (text === "") return { lines: [], total: 0, truncated: false };
  const all = text.split(/\r\n|\n/);
  if (all[all.length - 1] === "") all.pop(); // a final newline ends the last line, it does not start another
  const truncated = all.length > CODE_LINE_LIMIT;
  return { lines: truncated ? all.slice(0, CODE_LINE_LIMIT) : all, total: all.length, truncated };
}

/** What the details panel can describe. */
export type DetailsTarget =
  | { kind: "folder"; path: string; folders: readonly string[]; fileCount: number; bytes: number }
  | { kind: "file"; path: string; size: number; ext: string }
  | { kind: "labyrinth"; path: string; fileCount: number; bytes: number };

export type DetailsText = {
  title: string;
  /** Label / value pairs. */
  rows: [string, string][];
  /** One sentence shown under the rows (used by labyrinths). */
  note?: string;
};

const plural = (n: number, one: string, many = one + "s"): string => `${n} ${n === 1 ? one : many}`;

export function describeTarget(t: DetailsTarget): DetailsText {
  const title = t.path === "" ? ROOT_FOLDER_LABEL : t.path;
  if (t.kind === "folder") {
    // A room can swallow small neighbouring folders ("annexes"); list them so nothing is hidden.
    const folders = t.folders.length > 1 ? `${t.folders.length} (${t.folders.join(", ")})` : String(t.folders.length);
    return {
      title,
      rows: [
        ["Folders", folders],
        ["Files", String(t.fileCount)],
        ["Size", formatSize(t.bytes)],
      ],
    };
  }
  if (t.kind === "file") {
    return {
      title,
      rows: [
        ["Size", formatSize(t.size)],
        ["Extension", t.ext === "" ? "none" : t.ext],
      ],
    };
  }
  return {
    title,
    rows: [],
    note: `Sealed labyrinth — ${plural(t.fileCount, "file")}, ${formatSize(t.bytes)} (dependency/build folder, not expanded)`,
  };
}

export type LegendEntry = { kind: EntityKind; label: string; tier?: 1 | 2 | 3 };

/** The legend, one row per glyph. (Static for now; the glyphs themselves are drawn by panels.ts.) */
export const LEGEND_ENTRIES: readonly LegendEntry[] = [
  { kind: "boss", label: "Large file", tier: 1 },
  { kind: "trap", label: "TODO / FIXME" },
  { kind: "monster", label: "No matching test" },
  { kind: "chest", label: "Function / class" },
  { kind: "ghost", label: "Untouched for a year" },
  { kind: "glow", label: "Recently modified" },
  { kind: "lectern", label: "Code view" },
  { kind: "labyrinth", label: "Dependency folder (sealed)" },
  { kind: "exit", label: "Exit / stairs" },
];
