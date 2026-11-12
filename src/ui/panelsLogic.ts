// The pure (no DOM) half of the side panels: size formatting, breadcrumb segments, how much
// of a file the code view shows, and what the details panel says about a folder / file / labyrinth.
// Kept apart from panels.ts so it can be unit tested without a browser.

import { formatSize } from "../core/format";
import { ENTRANCE_ROOM_ID, basename, dirname } from "../core/paths";
import type { FileNode } from "../core/types";
import type { EntityKind } from "../render/glyphs";
import { explainFeature, type Feature } from "../signals/signals";
import type { Level } from "./explorer";

/** The code view renders at most this many lines (a huge file would freeze the page). */
export const CODE_LINE_LIMIT = 5000;
/** Each rendered line shows at most this many characters (a minified bundle is one enormous line). */
export const LINE_CHAR_LIMIT = 2000;

// formatSize lives in core/format.ts (signals explanations use it too); re-exported for the UI.
export { formatSize };

export type BreadcrumbSegment = {
  label: string;
  /** Index into the list of levels (0 = overview). Clicking jumps back up to that level. */
  depth: number;
};

/** The label for the root folder when it has to be named on its own. */
export const ROOT_FOLDER_LABEL = "(root folder)";

/** One segment per level from the overview down to the current one. */
export function breadcrumbSegments(
  repoName: string,
  levels: readonly Level[],
): BreadcrumbSegment[] {
  return levels.map((level, depth) => {
    if (level.kind === "overview") return { label: repoName, depth };
    if (level.kind === "room")
      return { label: level.roomId === ENTRANCE_ROOM_ID ? ROOT_FOLDER_LABEL : level.roomId, depth };
    return { label: basename(level.path), depth };
  });
}

export type CodeSlice = { lines: string[]; total: number; truncated: boolean };

/** Cuts a line to LINE_CHAR_LIMIT characters and marks the cut with "…". Short lines come back unchanged. */
export function clipLine(line: string): string {
  if (line.length <= LINE_CHAR_LIMIT) return line;
  let end = LINE_CHAR_LIMIT;
  // JS strings count UTF-16 units: do not leave the first half of an emoji (a surrogate pair) dangling.
  const last = line.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return line.slice(0, end) + "…";
}

/** The code-view note for a chest / trap / lectern that points past the rendered lines; null when the line is shown. */
export function lineBeyondMessage(line: number | undefined, slice: CodeSlice): string | null {
  if (line === undefined || !slice.truncated || line <= slice.lines.length) return null;
  return `Line ${line} is beyond the first ${CODE_LINE_LIMIT.toLocaleString("en-US")} lines shown.`;
}

/** Splits file text into lines (LF or CRLF) and keeps the first CODE_LINE_LIMIT of them, each clipped to LINE_CHAR_LIMIT. */
export function sliceCode(text: string): CodeSlice {
  if (text === "") return { lines: [], total: 0, truncated: false };
  const all = text.split(/\r\n|\n/);
  if (all[all.length - 1] === "") all.pop(); // a final newline ends the last line, it does not start another
  const truncated = all.length > CODE_LINE_LIMIT;
  const shown = (truncated ? all.slice(0, CODE_LINE_LIMIT) : all).map(clipLine);
  return { lines: shown, total: all.length, truncated };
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
    const folders =
      t.folders.length > 1
        ? `${t.folders.length} (${t.folders.join(", ")})`
        : String(t.folders.length);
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

// ---- signals (bosses, traps, ...) in the details panel -------------------------------------

export type SignalCounts = {
  bosses: number;
  traps: number;
  monsters: number;
  recent: number;
  cobwebs: number;
};

/**
 * Totals the signals of every file directly inside `folders` (a room and its annex folders).
 * `traps` counts TODO/FIXME markers; the others count files.
 */
export function countSignals(
  features: Readonly<Record<string, readonly Feature[]>>,
  folders: readonly string[],
): SignalCounts {
  const counts: SignalCounts = { bosses: 0, traps: 0, monsters: 0, recent: 0, cobwebs: 0 };
  const inRoom = new Set(folders);
  for (const [path, fs] of Object.entries(features)) {
    if (!inRoom.has(dirname(path))) continue;
    for (const f of fs) {
      if (f.kind === "boss") counts.bosses++;
      else if (f.kind === "trap") counts.traps += f.count;
      else if (f.kind === "monster") counts.monsters++;
      else if (f.kind === "glow") counts.recent++;
      else if (f.kind === "cobweb") counts.cobwebs++;
    }
  }
  return counts;
}

export const countsText = (c: SignalCounts): string =>
  `Bosses: ${c.bosses} · Traps: ${c.traps} · Monsters: ${c.monsters} · Recent: ${c.recent} · Cobwebs: ${c.cobwebs}`;

/** Details rows for a room: the counts, then any repo-wide notes ("no tests found"). */
export function roomSignalRows(
  features: Readonly<Record<string, readonly Feature[]>>,
  folders: readonly string[],
  notes: readonly string[],
): [string, string][] {
  return [
    ["Signals", countsText(countSignals(features, folders))],
    ...notes.map((n): [string, string] => ["Note", n]),
  ];
}

const FEATURE_LABELS: Record<Feature["kind"], string> = {
  boss: "Boss",
  trap: "Trap",
  monster: "Monster",
  glow: "Glow",
  cobweb: "Cobweb",
  labyrinth: "Labyrinth",
};

/** Details rows for a file: one per feature, with the reason in plain words. */
export function fileSignalRows(features: readonly Feature[], node: FileNode): [string, string][] {
  return features.map((f): [string, string] => [FEATURE_LABELS[f.kind], explainFeature(f, node)]);
}
