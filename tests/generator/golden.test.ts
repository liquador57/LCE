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

  it("generate(fixtureTree, 'golden-1') hashes to the pinned value", () => {
    const tree = normalize(fixtureEntries(), { kind: "local", name: "fixture" });
    expect(fnv1a(JSON.stringify(generate(tree, "golden-1")))).toBe(2434588943);
  });
});
