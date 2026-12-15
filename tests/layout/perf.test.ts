import { expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { makeSyntheticTree } from "../helpers/synthTree";

/** Median of `runs` timings after one warm-up run. */
function medianMs(fn: () => void, runs: number): number {
  fn();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)] as number;
}

// spec-explorer.md section 12: folder tree + compaction + grid + stats + edges.
test("lays out a 5,000-file repo in under 20 ms", () => {
  const tree = makeSyntheticTree(5_000, "perf");
  const ms = medianMs(() => void buildLayout(tree, "r"), 5);
  const cards = buildLayout(tree, "r").cards.length;
  console.log(`layout(5k files): ${ms.toFixed(1)} ms, ${cards} cards`);
  expect(ms).toBeLessThan(20);
});

test("lays out a 100,000-file repo in under 1.5 s", () => {
  const tree = makeSyntheticTree(100_000, "perf");
  const t0 = performance.now();
  const l = buildLayout(tree, "r");
  const ms = performance.now() - t0;
  console.log(`layout(100k files): ${ms.toFixed(0)} ms, ${l.cards.length} cards`);
  expect(ms).toBeLessThan(1500);
}, 30_000);
