import { describe, expect, test } from "vitest";
import { normalize } from "../../src/scanner/normalize";
import { comparePaths } from "../../src/core/paths";
import type { RawEntry, SourceRef } from "../../src/core/types";
import { fixtureEntries } from "../helpers/fixture";

const local: SourceRef = { kind: "local", name: "sample-repo" };
const file = (path: string, size = 1): RawEntry => ({ path, kind: "file", size });
const paths = (es: RawEntry[]) => normalize(es, local).nodes.map((n) => n.path);

describe("normalize", () => {
  test("converts backslashes and strips leading ./ and /", () => {
    expect(paths([file(".\\src\\a.ts"), file("/b.ts"), file("./c.ts")])).toEqual([
      "b.ts",
      "c.ts",
      "src",
      "src/a.ts",
    ]);
  });

  test("adds missing parent dirs", () => {
    const nodes = normalize([file("a/b/c.ts")], local).nodes;
    expect(nodes.map((n) => [n.path, n.type])).toEqual([
      ["a", "dir"],
      ["a/b", "dir"],
      ["a/b/c.ts", "file"],
    ]);
  });

  test("dedupes (first wins) and sorts with comparePaths", () => {
    const input = [file("z.ts", 1), file("b/a.ts"), file("z.ts", 99), file("B.ts"), file("b/a.ts")];
    const out = normalize(input, local).nodes;
    const ps = out.map((n) => n.path);
    expect(ps).toEqual([...new Set(ps)].sort(comparePaths));
    expect(ps).toEqual(["B.ts", "b", "b/a.ts", "z.ts"]);
    expect(out.find((n) => n.path === "z.ts")?.size).toBe(1);
  });

  test("dirs have size 0; ext computed; modified preserved only when given", () => {
    const nodes = normalize(
      [
        { path: "d", kind: "dir", size: 123 },
        { path: "d/X.TS", kind: "file", size: 5, modified: 42 },
        file("Makefile"),
      ],
      local,
    ).nodes;
    const by = Object.fromEntries(nodes.map((n) => [n.path, n]));
    expect(by["d"]?.size).toBe(0);
    expect(by["d"]?.ext).toBe("");
    expect(by["d/X.TS"]?.ext).toBe("ts");
    expect(by["d/X.TS"]?.modified).toBe(42);
    expect(by["Makefile"]).toBeDefined();
    expect("modified" in (by["Makefile"] as object)).toBe(false);
  });

  test("empty input gives empty nodes without throwing", () => {
    expect(normalize([], local)).toEqual({ source: local, nodes: [], truncated: false });
  });

  test("single root file gives one node", () => {
    expect(paths([file("a.ts")])).toEqual(["a.ts"]);
  });

  test("case-only siblings both kept", () => {
    expect(paths([file("README.md"), file("readme.md")])).toEqual(["README.md", "readme.md"]);
  });

  test("passes truncated through", () => {
    expect(normalize([], local, true).truncated).toBe(true);
  });

  test("handles very deep paths without recursion", () => {
    const deep = Array.from({ length: 3000 }, (_, i) => `d${i}`).join("/") + "/f.ts";
    expect(normalize([file(deep)], local).nodes).toHaveLength(3001);
  });

  test("fixture snapshot", () => {
    const tree = normalize(fixtureEntries(), local);
    expect(tree.nodes).toHaveLength(EXPECTED_COUNT);
    expect(tree.nodes[0]?.path).toBe(".gitignore");
    expect(tree.nodes[tree.nodes.length - 1]?.path).toBe("tsconfig.json");
    expect(tree.nodes.some((n) => n.path === "src/weird #&% name.ts")).toBe(true);
    expect(tree.nodes.some((n) => n.path === "empty-dir/.gitkeep")).toBe(true);
    expect(tree.nodes.some((n) => n.path === "node_modules/left-pad/index.js")).toBe(true);
  });
});

const EXPECTED_COUNT = 36; // 25 files + 11 folders
