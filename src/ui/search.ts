// Fuzzy path search (pure: no DOM). The query only has to be a SUBSEQUENCE of the path, so
// "gen" matches "src/generator/generate.ts" and "sgt" matches "src/generator/tree.ts" too.
// Among all the ways to line the query up with the path we keep the best-scoring one, where
// "best" means: letters that touch each other, letters at the start of a word or of the file
// name, and letters inside the file name (rather than a folder name) all score extra.

import { comparePaths } from "../core/paths";

const BASE = 10; // every matched character
const CONSECUTIVE = 10; // matched right after the previous matched character
const BOUNDARY = 8; // first character, or right after / - _ . or a space, or a lower->UPPER step
const IN_BASENAME = 6; // inside the file name instead of a folder name
const BASENAME_START = 6; // the first character of the file name
const LENGTH_PENALTY = 0.01; // per path character: shorter paths win otherwise equal matches

const SEPARATORS = "/-_. ";

type Alignment = { score: number; positions: number[] };

/** Lines `query` up with `path` as well as possible, or returns null if it is not a subsequence. */
function align(query: string, path: string): Alignment | null {
  const q = query.toLowerCase();
  const text = path.toLowerCase();
  const m = q.length;
  const n = text.length;
  if (m === 0 || m > n) return null;

  // Cheap rejection first: almost every path in a big repo fails this linear scan.
  let qi = 0;
  for (let j = 0; j < n && qi < m; j++) if (text.charCodeAt(j) === q.charCodeAt(qi)) qi++;
  if (qi < m) return null;

  const baseStart = path.lastIndexOf("/") + 1;
  /** What matching a query character at path index j is worth on its own. */
  const charScore = (j: number): number => {
    let s = BASE;
    const prev = path.charAt(j - 1);
    const here = path.charAt(j);
    if (
      j === 0 ||
      SEPARATORS.includes(prev) ||
      (prev >= "a" && prev <= "z" && here >= "A" && here <= "Z")
    )
      s += BOUNDARY;
    if (j >= baseStart) s += IN_BASENAME;
    if (j === baseStart) s += BASENAME_START;
    return s;
  };

  // Dynamic programming. score[i][j] = best total with query char i matched at path index j
  // (-Infinity when impossible); from[i][j] remembers which index matched query char i-1.
  const NONE = Number.NEGATIVE_INFINITY;
  const score: Float64Array[] = [];
  const from: Int32Array[] = [];
  for (let i = 0; i < m; i++) {
    const row = new Float64Array(n).fill(NONE);
    const back = new Int32Array(n).fill(-1);
    score.push(row);
    from.push(back);
    const prevRow = i > 0 ? (score[i - 1] as Float64Array) : null;
    // Running best of prevRow[0..j-2], with where it was (a non-adjacent previous match).
    let farBest = NONE;
    let farAt = -1;
    for (let j = 0; j < n; j++) {
      if (prevRow && j >= 2 && (prevRow[j - 2] as number) > farBest) {
        farBest = prevRow[j - 2] as number;
        farAt = j - 2;
      }
      if (text.charCodeAt(j) !== q.charCodeAt(i)) continue;
      if (!prevRow) {
        row[j] = charScore(j);
        continue;
      }
      let best = farBest;
      let at = farAt;
      const adjacent = j >= 1 ? (prevRow[j - 1] as number) + CONSECUTIVE : NONE;
      if (adjacent > best) {
        best = adjacent;
        at = j - 1;
      }
      if (best === NONE) continue;
      row[j] = best + charScore(j);
      back[j] = at;
    }
  }

  const last = score[m - 1] as Float64Array;
  let end = -1;
  let top = NONE;
  for (let j = 0; j < n; j++) {
    if ((last[j] as number) > top) {
      top = last[j] as number;
      end = j;
    }
  }
  if (end < 0) return null;

  const positions: number[] = new Array<number>(m);
  for (let i = m - 1, j = end; i >= 0; i--) {
    positions[i] = j;
    j = (from[i] as Int32Array)[j] as number;
  }
  return { score: top - n * LENGTH_PENALTY, positions };
}

/** Whitespace in a query is ignored ("src main" == "srcmain"). */
const clean = (query: string): string => query.replace(/\s+/g, "");

/** The best matches for `query`, best first; equal scores fall back to comparePaths order. */
export function fuzzyRank(
  query: string,
  paths: readonly string[],
  limit = 20,
): { path: string; score: number }[] {
  const q = clean(query);
  if (q === "") return [];
  const out: { path: string; score: number }[] = [];
  for (const path of paths) {
    const a = align(q, path);
    if (a) out.push({ path, score: a.score });
  }
  out.sort((a, b) => b.score - a.score || comparePaths(a.path, b.path));
  return out.slice(0, limit);
}

/** Indices in `path` of the characters the best match uses (for bolding), or null if no match. */
export function matchPositions(query: string, path: string): number[] | null {
  const q = clean(query);
  return q === "" ? null : (align(q, path)?.positions ?? null);
}
