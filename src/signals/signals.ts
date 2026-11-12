// Repo signals as dungeon features (spec section 6): big files become bosses, TODOs become traps,
// source files without a test become monsters, recently changed files glow, long-untouched files
// grow cobwebs, and dependency folders are labyrinths. Pure and deterministic: the clock is passed
// in as `now`, nothing is random, and every walk over the tree is a plain loop.

import { formatSize } from "../core/format";
import { DEFAULT_LABYRINTHS, isInLabyrinth } from "../core/labyrinths";
import { ownGet, pathRecord } from "../core/records";
import { basename, comparePaths } from "../core/paths";
import type { FileNode, FileTree } from "../core/types";
import { langFromExt } from "../outline/outline";
import { isProbablyText, type ScanResults } from "../scanner/contentScan";

export type Feature =
  | { kind: "boss"; tier: 1 | 2 | 3 }
  | { kind: "trap"; count: number }
  | { kind: "monster" }
  | { kind: "glow" }
  | { kind: "cobweb" }
  | { kind: "labyrinth"; fileCount: number; bytes: number };

const DAY_MS = 86_400_000;
/** Modified within this long ago: the file glows. */
export const GLOW_DAYS = 14;
/** Not modified for at least this long: the file grows cobwebs. */
export const COBWEB_DAYS = 365;

/** Share of text files (by size, biggest first) that are bosses of tier 1 / 2 / 3 (cumulative). */
const BOSS_SHARES = [0.01, 0.05, 0.1] as const;
/** From this many text files on, a repo always has at least one tier-1 boss. */
const MIN_FILES_FOR_BOSS = 5;

// ---- test files -----------------------------------------------------------------------------

/** Folder names (compared in lower case, so .NET's `Tests/` counts) that mark everything inside them as tests. */
const TEST_DIRS: ReadonlySet<string> = new Set(["test", "tests", "__tests__", "spec", "specs"]);

/** File name without its last extension: "a.test.ts" -> "a.test". */
function stemOf(path: string): string {
  const name = basename(path);
  const i = name.lastIndexOf(".");
  return i <= 0 ? name : name.slice(0, i);
}

/** Strips one test affix from a file stem: "a.test" -> "a", "test_a" -> "a", "a_test" -> "a", "ATest" -> "A". */
function stripTestAffix(stem: string): string {
  // Order matters only in that each form is exclusive: a stem has at most one of these.
  const dotted = /^(.+)\.(?:test|spec)$/.exec(stem);
  if (dotted) return dotted[1] as string;
  if (stem.startsWith("test_") && stem.length > 5) return stem.slice(5);
  if (stem.endsWith("_test") && stem.length > 5) return stem.slice(0, -5);
  // "Test"/"Tests" must be capitalised and follow something, so "contest" and "latest" are not tests.
  const camel = /^(.+)Tests?$/.exec(stem);
  if (camel) return camel[1] as string;
  return stem;
}

/**
 * True for names and places that mean "this is a test":
 * `a.test.ts`, `a.spec.js`, `test_a.py`, `a_test.py`, `a_test.go`, `ATest.java`, `ATests.cs`,
 * and anything inside a `test`, `tests`, `__tests__`, `spec` or `specs` folder (any letter case).
 */
export function isTestFile(path: string): boolean {
  const segments = path.split("/");
  segments.pop(); // the file name itself is not a folder
  if (segments.some((s) => TEST_DIRS.has(s.toLowerCase()))) return true;
  return stripTestAffix(stemOf(path)) !== stemOf(path);
}

/** The name a test is "about": directories, extension and test affixes removed. */
function testBaseName(path: string): string {
  return stripTestAffix(stemOf(path));
}

/** True when some test file has the same base name as this source file. */
export function hasMatchingTest(path: string, testBaseNames: ReadonlySet<string>): boolean {
  return testBaseNames.has(stemOf(path));
}

// ---- features -------------------------------------------------------------------------------

/** The outermost labyrinth folder containing `path`'s folders, or null. ("a/node_modules/b/c.js" -> "a/node_modules".) */
function labyrinthFolderOf(path: string, names: readonly string[]): string | null {
  const segments = path.split("/");
  segments.pop();
  for (let i = 0; i < segments.length; i++) {
    if (names.includes(segments[i] as string)) return segments.slice(0, i + 1).join("/");
  }
  return null;
}

/** True when the tree has at least one test file outside labyrinth folders. */
function hasAnyTest(files: readonly FileNode[], names: readonly string[]): boolean {
  return files.some((n) => !isInLabyrinth(n.path, names) && isTestFile(n.path));
}

/**
 * Computes every feature of a tree, keyed by file path (labyrinths: by folder path).
 * A path appears only if it has at least one feature; features come in the fixed order
 * boss, trap, monster, glow, cobweb, labyrinth.
 * `labyrinthNames` must be the same list the dungeon was generated with (a shared link can override it).
 */
export function computeFeatures(
  tree: FileTree,
  scan: ScanResults,
  now: number,
  labyrinthNames: readonly string[] = DEFAULT_LABYRINTHS,
): Record<string, Feature[]> {
  const files = tree.nodes.filter((n) => n.type === "file");
  const outside = files.filter((n) => !isInLabyrinth(n.path, labyrinthNames));

  // One list per feature kind, merged in the fixed order at the end.
  const bosses = new Map<string, Feature>();
  const traps = new Map<string, Feature>();
  const monsters = new Map<string, Feature>();
  const ages = new Map<string, Feature>();
  const labyrinths = new Map<string, Feature>();

  // Bosses: rank text files by size, biggest first (ties by path), and cut at 1% / 5% / 10%.
  const text = outside
    .filter(isProbablyText)
    .sort((a, b) => b.size - a.size || comparePaths(a.path, b.path));
  const n = text.length;
  const cut1 = Math.floor(n * BOSS_SHARES[0]);
  // Small repos still get one boss; the other cut-offs never sit below it.
  const t1 = n >= MIN_FILES_FOR_BOSS ? Math.max(1, cut1) : cut1;
  const t2 = Math.max(t1, Math.floor(n * BOSS_SHARES[1]));
  const t3 = Math.max(t2, Math.floor(n * BOSS_SHARES[2]));
  for (let i = 0; i < t3; i++) {
    const node = text[i] as FileNode;
    if (node.size <= 0) break; // sorted by size, so every later file is empty too
    bosses.set(node.path, { kind: "boss", tier: i < t1 ? 1 : i < t2 ? 2 : 3 });
  }

  // Traps: straight from the content scan.
  for (const node of outside) {
    const todos = ownGet(scan, node.path)?.todos.length ?? 0;
    if (todos > 0) traps.set(node.path, { kind: "trap", count: todos });
  }

  // Monsters: source files with no test of the same base name (only judged when the repo has tests).
  if (hasAnyTest(files, labyrinthNames)) {
    const testNames = new Set<string>();
    for (const node of outside) if (isTestFile(node.path)) testNames.add(testBaseName(node.path));
    for (const node of outside) {
      if (langFromExt(node.ext) === null || isTestFile(node.path)) continue;
      if (!hasMatchingTest(node.path, testNames)) monsters.set(node.path, { kind: "monster" });
    }
  }

  // Age: only where the source reported a modified time (local folders, not GitHub).
  for (const node of outside) {
    if (node.modified === undefined) continue;
    const age = now - node.modified;
    if (age <= GLOW_DAYS * DAY_MS) ages.set(node.path, { kind: "glow" });
    else if (age >= COBWEB_DAYS * DAY_MS) ages.set(node.path, { kind: "cobweb" });
  }

  // Labyrinths: total up the files under each outermost dependency folder.
  for (const node of files) {
    const folder = labyrinthFolderOf(node.path, labyrinthNames);
    if (folder === null) continue;
    const prev = labyrinths.get(folder) as
      { kind: "labyrinth"; fileCount: number; bytes: number } | undefined;
    labyrinths.set(folder, {
      kind: "labyrinth",
      fileCount: (prev?.fileCount ?? 0) + 1,
      bytes: (prev?.bytes ?? 0) + node.size,
    });
  }

  const out = pathRecord<Feature[]>(); // paths like "__proto__" must be ordinary keys
  for (const group of [bosses, traps, monsters, ages, labyrinths]) {
    for (const [path, feature] of group) (out[path] ??= []).push(feature);
  }
  return out;
}

/** Repo-wide remarks shown on the entrance room (e.g. why there are no monsters). */
export function roomNotes(
  tree: FileTree,
  labyrinthNames: readonly string[] = DEFAULT_LABYRINTHS,
): string[] {
  return hasAnyTest(
    tree.nodes.filter((n) => n.type === "file"),
    labyrinthNames,
  )
    ? []
    : ["no tests found"];
}

// ---- explanations ---------------------------------------------------------------------------

const BOSS_PERCENT = { 1: 1, 2: 5, 3: 10 } as const;

/** One sentence saying why `node` has this feature. */
export function explainFeature(f: Feature, node: FileNode): string {
  switch (f.kind) {
    case "boss":
      return `Large file: in the top ${BOSS_PERCENT[f.tier]}% of text files by size (${formatSize(node.size)}).`;
    case "trap":
      return `${f.count} TODO/FIXME marker(s) in this file.`;
    case "monster": {
      const ext = node.ext === "" ? "" : `.${node.ext}`;
      return `No matching test file found by name (e.g. ${stemOf(node.path)}.test${ext}).`;
    }
    case "glow":
      return `Modified in the last ${GLOW_DAYS} days (file modified time, not git history).`;
    case "cobweb":
      return "Not modified for over a year (file modified time, not git history).";
    case "labyrinth":
      return `Dependency/build folder with ${f.fileCount} files (${formatSize(f.bytes)}), kept sealed.`;
  }
}
