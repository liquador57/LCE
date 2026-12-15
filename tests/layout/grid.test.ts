import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import type { FileTree } from "../../src/core/types";
import { buildLayout } from "../../src/layout/build";
import { LAYOUT_VERSION, shelfWidth } from "../../src/layout/grid";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";
import { edgeProblems, layoutProblems } from "./invariants";

const GOLDEN = join(dirname(fileURLToPath(import.meta.url)), "golden", "sample-repo.json");
const fixture = (): FileTree => normalize(fixtureEntries(), { kind: "local", name: "sample-repo" });

describe("shelfWidth", () => {
  test("300 leaves wrap 22 wide", () => {
    expect(shelfWidth(Array.from({ length: 300 }, () => ({ w: 1, h: 1 })))).toBe(22);
  });
  test("one child: its own width", () => {
    expect(shelfWidth([{ w: 7, h: 2 }])).toBe(7);
  });
});

describe("buildLayout", () => {
  test("the fixture repo: every promise holds", () => {
    const l = buildLayout(fixture(), "sample-repo");
    expect(layoutProblems(l)).toEqual([]);
    expect(edgeProblems(l)).toEqual([]);
    expect(l.layoutVersion).toBe(LAYOUT_VERSION);
  });

  test.each([5_000, 20_000])("a synthetic repo of %i files: every promise holds", (n) => {
    const l = buildLayout(makeSyntheticTree(n, "grid"), "synthetic");
    expect(layoutProblems(l)).toEqual([]);
    if (n <= 5_000) expect(edgeProblems(l)).toEqual([]); // the pairwise line check is quadratic
  });

  test("a wide folder wraps into a near-square block", () => {
    const tree = normalize(
      Array.from({ length: 300 }, (_, i) => ({
        path: `w/d${String(i).padStart(3, "0")}/f.ts`,
        kind: "file" as const,
        size: 1,
      })),
      { kind: "local", name: "r" },
    );
    const l = buildLayout(tree, "r");
    expect(layoutProblems(l)).toEqual([]);
    expect(edgeProblems(l)).toEqual([]);
    expect(l.cols).toBeLessThan(30);
    expect(l.rows).toBeLessThan(30);
  });

  test("deterministic: same tree, same bytes; input order does not matter", () => {
    const a = JSON.stringify(buildLayout(fixture(), "sample-repo"));
    const b = JSON.stringify(buildLayout(fixture(), "sample-repo"));
    const shuffled = normalize([...fixtureEntries()].reverse(), {
      kind: "local",
      name: "sample-repo",
    });
    expect(b).toBe(a);
    expect(JSON.stringify(buildLayout(shuffled, "sample-repo"))).toBe(a);
  });

  test("changing a file's size moves no card", () => {
    const t = fixture();
    const bigger: FileTree = {
      ...t,
      nodes: t.nodes.map((n) => (n.type === "file" ? { ...n, size: n.size * 7 + 3 } : n)),
    };
    const cells = (tree: FileTree) => buildLayout(tree, "r").cards.map((c) => [c.id, c.col, c.row]);
    expect(cells(bigger)).toEqual(cells(t));
  });

  test("matches the golden layout of the fixture repo", () => {
    // Written once (or with UPDATE_GOLDEN=1) and reviewed by eye; compared as data, not text.
    const l = buildLayout(fixture(), "sample-repo");
    if (!existsSync(GOLDEN) || process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, JSON.stringify(l));
    expect(l).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
  });
});
