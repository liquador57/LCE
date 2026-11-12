import { describe, expect, it } from "vitest";
import { deriveRng, fnv1a, mulberry32 } from "../../src/core/rng";
import { generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";

// Golden vectors: pinned outputs that detect accidental changes to determinism.
// If this fails, the layout algorithm changed — bump GENERATOR_VERSION and update the golden values.
describe("golden determinism", () => {
  it("mulberry32(42) yields the pinned sequence", () => {
    const r = mulberry32(42);
    expect([r(), r(), r()]).toEqual([0.6011037519201636, 0.44829055899754167, 0.8524657934904099]);
  });

  it("deriveRng('s','a') yields the pinned first value", () => {
    expect(deriveRng("s", "a").next()).toBe(0.8734900690615177);
  });

  // GENERATOR_VERSION 2 (layout modes), one hash per layout.
  it.each([
    ["procedural", 2361783719],
    ["down", 3860364184],
    ["right", 2565729132],
  ] as const)(
    "generate(fixtureTree, 'golden-1', %s) hashes to the pinned value",
    (layout, hash) => {
      const tree = normalize(fixtureEntries(), { kind: "local", name: "fixture" });
      expect(fnv1a(JSON.stringify(generate(tree, "golden-1", { layout })))).toBe(hash);
    },
  );
});
