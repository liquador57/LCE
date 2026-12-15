// What the explorer's panels and cards say (spec-explorer.md section 10). Pure, so it is unit tested;
// plain words only (section 10.5).

import { formatSize } from "../core/format";
import { CELL } from "../layout/grid";
import type { CardIndex } from "../layout/hit";
import type { Card, GridLayout } from "../layout/types";
import { CATEGORY_LABEL, CATEGORY_ORDER, type FileCategory } from "../model/fileType";
import type { FileDetailsData, FolderFile } from "../worker/protocol";

/** The short text tag of a category, shown with its colour on cards and in the legend. */
export const CATEGORY_TAG: Record<FileCategory, string> = {
  ts: "TS",
  js: "JS",
  style: "CSS",
  markup: "HTML",
  data: "DATA",
  docs: "DOCS",
  media: "IMG",
  config: "CFG",
  test: "TEST",
  code: "CODE",
  other: "OTHER",
};

const plural = (n: number, one: string, many = `${one}s`): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** A card's title: the repository name for the root, else the label (a folder or a compacted chain). */
export function cardTitle(c: Card, repoName: string): string {
  return c.parent === null ? repoName : c.label;
}

/** The counts line of a card: "12 files · 348 in subtree · 84 KB". */
export function countsLine(c: Card): string {
  const s = c.stats;
  if (c.collapsed)
    return `collapsed · ${plural(s.totalFiles, "file")} · ${formatSize(s.totalBytes)}`;
  return `${plural(s.directFiles, "file")} · ${s.totalFiles.toLocaleString("en-US")} in subtree · ${formatSize(s.totalBytes)}`;
}

/** The details panel rows for a folder card. */
export function folderRows(c: Card): [string, string][] {
  const s = c.stats;
  const rows: [string, string][] = [["Path", c.parent === null ? "(repository root)" : c.path]];
  if (c.collapsed) {
    rows.push(["Contents", "collapsed: files are not listed"]);
  } else {
    rows.push(["Files here", s.directFiles.toLocaleString("en-US")]);
    rows.push(["Subfolders", s.subfolders.toLocaleString("en-US")]);
  }
  rows.push(["Files in subtree", s.totalFiles.toLocaleString("en-US")]);
  rows.push(["Size", formatSize(s.totalBytes)]);
  if (s.byCategory.length > 0)
    rows.push([
      "Types",
      s.byCategory
        .map(([cat, n]) => `${CATEGORY_TAG[cat]} ${n.toLocaleString("en-US")}`)
        .join(" · "),
    ]);
  if (c.folders.length > 1) rows.push(["Folders shown together", c.folders.join(", ")]);
  return rows;
}

/** The details panel rows for a file (details arrive after the file is read). */
export function fileRows(f: FolderFile, d: FileDetailsData | null): [string, string][] {
  const rows: [string, string][] = [
    ["Path", f.path],
    ["Type", `${CATEGORY_LABEL[f.category]} (${f.tag})`],
    ["Size", formatSize(f.size)],
  ];
  if (f.modified !== undefined)
    rows.push(["Modified", new Date(f.modified).toISOString().slice(0, 10)]);
  if (d && !d.binary) {
    if (d.scan.lines > 0) rows.push(["Lines", d.scan.lines.toLocaleString("en-US")]);
    if (d.scan.todos.length > 0)
      rows.push(["TODO notes", d.scan.todos.length.toLocaleString("en-US")]);
    if (d.symbols.length > 0) rows.push(["Outline", plural(d.symbols.length, "entry", "entries")]);
  }
  return rows;
}

/** What the file view says instead of code, or null when there is code to show. */
export function fileNote(d: FileDetailsData): string | null {
  if (d.binary) return "Binary file: there is no text to show.";
  if (d.unavailable) return "File contents were not included in this snapshot.";
  if (d.text === "") return "This file is empty.";
  return null;
}

export type ChipGroup = { category: FileCategory | null; files: FolderFile[] };

/** More files than this and the sheet groups them by category. */
export const GROUP_ABOVE = 30;

/** The sheet's file chips: one group, or one per category (in CATEGORY_ORDER) for big folders. */
export function groupChips(files: readonly FolderFile[]): ChipGroup[] {
  if (files.length <= GROUP_ABOVE) return [{ category: null, files: [...files] }];
  return CATEGORY_ORDER.map((category) => ({
    category,
    files: files.filter((f) => f.category === category),
  })).filter((g) => g.files.length > 0);
}

export type LegendRow = { category: FileCategory; label: string; tag: string; count: number };

/** One legend row per category that has files outside collapsed folders, with the repo-wide count. */
export function legendRows(layout: GridLayout): LegendRow[] {
  const counts = new Map<FileCategory, number>();
  for (const c of layout.cards)
    for (const [cat, n] of c.stats.byCategory) counts.set(cat, (counts.get(cat) ?? 0) + n);
  return CATEGORY_ORDER.filter((c) => counts.has(c)).map((category) => ({
    category,
    label: CATEGORY_LABEL[category],
    tag: CATEGORY_TAG[category],
    count: counts.get(category) as number,
  }));
}

const BY_NAME = new Map<string, FileCategory>();
for (const c of CATEGORY_ORDER) {
  BY_NAME.set(c, c);
  BY_NAME.set(CATEGORY_TAG[c].toLowerCase(), c);
}
BY_NAME.set("typescript", "ts");
BY_NAME.set("javascript", "js");
BY_NAME.set("tests", "test");
BY_NAME.set("json", "data");
BY_NAME.set("md", "docs");

/** Splits `type:ts,test foo` into categories and the rest of the query. Unknown types stay text. */
export function parseTypeQuery(q: string): { categories: FileCategory[]; rest: string } {
  const categories: FileCategory[] = [];
  const rest: string[] = [];
  for (const word of q.trim().split(/\s+/)) {
    const m = /^type:(.+)$/i.exec(word);
    const cats = m ? (m[1] as string).split(",").map((t) => BY_NAME.get(t.toLowerCase())) : [];
    if (m && cats.every((c) => c !== undefined)) {
      for (const c of cats) if (c && !categories.includes(c)) categories.push(c);
    } else if (word !== "") rest.push(word);
  }
  return { categories, rest: rest.join(" ") };
}

/** The selected card's ancestors, root first, for the breadcrumb. */
export function breadcrumb(
  ix: CardIndex,
  id: string | null,
  repoName: string,
): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  let c = id === null ? undefined : ix.byId.get(id);
  while (c) {
    out.unshift({ id: c.id, label: cardTitle(c, repoName) });
    c = c.parent === null ? undefined : ix.byId.get(c.parent);
  }
  if (out.length === 0) {
    const root = ix.cards.find((k) => k.parent === null);
    if (root) out.push({ id: root.id, label: repoName });
  }
  return out;
}

/** The text of the active type filter row, e.g. "Showing: TypeScript, Tests". */
export function filterText(filter: readonly FileCategory[]): string {
  return `Showing folders with: ${filter.map((c) => CATEGORY_LABEL[c]).join(", ")}`;
}

/** Card height on screen at which a card is drawn in full (spec section 10.1). */
export const FULL_DETAIL_PX = 110;
export { CELL };
