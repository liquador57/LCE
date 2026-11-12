import { expect, it } from "vitest";
import { generate } from "../../src/generator/generate";
import { makeSyntheticTree } from "../helpers/synthTree";

it("generates a 100k-file repo in under 1.5 s", () => {
  const tree = makeSyntheticTree(100_000, "p");
  const t0 = performance.now();
  const d = generate(tree, "perf");
  const ms = performance.now() - t0;
  console.log(`generate(100k files): ${ms.toFixed(0)} ms, ${d.rooms.length} rooms`);
  expect(d.rooms.length).toBeLessThanOrEqual(400);
  expect(d.corridors.length).toBe(d.rooms.length - 1); // every non-entrance room is connected
  expect(ms).toBeLessThan(1500);
});
