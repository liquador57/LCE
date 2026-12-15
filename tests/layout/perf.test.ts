import { expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { makeSyntheticTree } from "../helpers/synthTree";

/**
 * Best of `runs` timings after one warm-up run. The best run, not the median: the whole suite runs in
 * parallel, and other test files stealing the CPU only ever make a run slower.
 */
function bestMs(fn: () => void, runs: number): number {
  fn();
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}

// spec-explorer.md section 12: folder tree + compaction + grid + stats + edges.
// The spec's targets (20 ms and 1.5 s) are checked when this file runs ALONE: `npm run test:perf` sets
// Vitest's mode to "perf". In the full suite many test files share the CPU, so the bounds there are loose: enough
// to catch an accidentally quadratic algorithm, not a few milliseconds.
const STRICT = import.meta.env.MODE === "perf";

test("lays out a 5,000-file repo in under 20 ms", () => {
  const tree = makeSyntheticTree(5_000, "perf");
  const ms = bestMs(() => void buildLayout(tree, "r"), 15);
  const cards = buildLayout(tree, "r").cards.length;
  console.log(`layout(5k files): ${ms.toFixed(1)} ms, ${cards} cards`);
  expect(ms).toBeLessThan(STRICT ? 20 : 200);
});

test("lays out a 100,000-file repo in under 1.5 s", () => {
  const tree = makeSyntheticTree(100_000, "perf");
  const t0 = performance.now();
  const l = buildLayout(tree, "r");
  const ms = performance.now() - t0;
  console.log(`layout(100k files): ${ms.toFixed(0)} ms, ${l.cards.length} cards`);
  expect(ms).toBeLessThan(STRICT ? 1500 : 6000);
}, 30_000);
