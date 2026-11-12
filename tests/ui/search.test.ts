import { describe, expect, test } from "vitest";
import { fuzzyRank, matchPositions } from "../../src/ui/search";

const PATHS = [
  "src/agent/engine.ts",
  "src/generator/generate.ts",
  "README.md",
  "src/util/strings.ts",
  "src/core/engine.ts",
];

describe("fuzzyRank", () => {
  test("empty (or blank) query returns nothing", () => {
    expect(fuzzyRank("", PATHS)).toEqual([]);
    expect(fuzzyRank("   ", PATHS)).toEqual([]);
  });

  test('"gen" ranks generate.ts above engine.ts', () => {
    const ranked = fuzzyRank("gen", PATHS).map((r) => r.path);
    expect(ranked.indexOf("src/generator/generate.ts")).toBeGreaterThanOrEqual(0);
    expect(ranked.indexOf("src/generator/generate.ts")).toBeLessThan(
      ranked.indexOf("src/agent/engine.ts"),
    );
  });

  test("non-subsequences are excluded; matching is case-insensitive", () => {
    expect(fuzzyRank("zzz", PATHS)).toEqual([]);
    expect(fuzzyRank("readme", PATHS).map((r) => r.path)).toEqual(["README.md"]);
  });

  test("a basename match beats the same letters in a folder name", () => {
    const ranked = fuzzyRank("util", ["util/other.ts", "src/util.ts"]).map((r) => r.path);
    expect(ranked[0]).toBe("src/util.ts");
  });

  test("consecutive characters beat scattered ones", () => {
    const ranked = fuzzyRank("str", ["src/t/r/xs.ts", "src/strings.ts"]).map((r) => r.path);
    expect(ranked[0]).toBe("src/strings.ts");
  });

  test("ties fall back to code-unit path order", () => {
    const ranked = fuzzyRank("a", ["b/a", "c/a", "d/a"]);
    expect(ranked.map((r) => r.path)).toEqual(["b/a", "c/a", "d/a"]);
    expect(new Set(ranked.map((r) => r.score)).size).toBe(1);
  });

  test("respects the limit (default 20)", () => {
    const many = Array.from({ length: 50 }, (_, i) => `src/file${String(i).padStart(2, "0")}.ts`);
    expect(fuzzyRank("file", many)).toHaveLength(20);
    expect(fuzzyRank("file", many, 5)).toHaveLength(5);
  });

  test("scores are returned best first", () => {
    const scores = fuzzyRank("e", PATHS).map((r) => r.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });
});

describe("matchPositions", () => {
  test("returns the indices of the matched characters, in order", () => {
    expect(matchPositions("gen", "src/generator/generate.ts")).toEqual([14, 15, 16]);
  });

  test("returns null when the query is not a subsequence", () => {
    expect(matchPositions("xyz", "src/a.ts")).toBeNull();
  });
});
