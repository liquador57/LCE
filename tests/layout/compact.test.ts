import { describe, expect, test } from "vitest";
import type { RawEntry } from "../../src/core/types";
import { compactChains, type CompactNode } from "../../src/layout/compact";
import { DEFAULT_COLLAPSED, buildFolderTree } from "../../src/model/folders";
import { normalize } from "../../src/scanner/normalize";

const build = (paths: string[]): CompactNode => {
  const entries: RawEntry[] = paths.map((path) => ({ path, kind: "file", size: 1 }));
  const tree = normalize(entries, { kind: "local", name: "r" });
  return compactChains(buildFolderTree(tree, DEFAULT_COLLAPSED, "r"));
};
const labels = (c: CompactNode): string[] => c.children.map((k) => k.label);

describe("compactChains", () => {
  test("a folder chain with no files becomes one card", () => {
    const root = build(["a/b/c/x.ts"]);
    expect(labels(root)).toEqual(["a/b/c"]);
    const c = root.children[0]!;
    expect(c.id).toBe("a/b/c");
    expect(c.folders).toEqual(["a", "a/b", "a/b/c"]);
    expect(c.depth).toBe(1);
  });

  test("a folder with a file of its own is not merged", () => {
    const root = build(["a/readme.md", "a/b/x.ts"]);
    expect(labels(root)).toEqual(["a"]);
    expect(labels(root.children[0]!)).toEqual(["b"]);
    expect(root.children[0]!.children[0]!.depth).toBe(2);
  });

  test("a folder with two subfolders is not merged", () => {
    const root = build(["a/b/x.ts", "a/c/y.ts"]);
    expect(labels(root)).toEqual(["a"]);
    expect(labels(root.children[0]!)).toEqual(["b", "c"]);
  });

  test("the root is never merged", () => {
    const root = build(["only/x.ts"]);
    expect(root.id).toBe("");
    expect(root.label).toBe("r");
    expect(labels(root)).toEqual(["only"]);
  });

  test("a collapsed folder ends a chain and stays a card of its own", () => {
    const root = build(["web/node_modules/p/i.js"]);
    expect(labels(root)).toEqual(["web"]);
    expect(labels(root.children[0]!)).toEqual(["node_modules"]);
    expect(root.children[0]!.children[0]!.node.collapsed).toBe(true);
  });

  test("depth counts the merged folders above", () => {
    const root = build(["a/b/c/d/x.ts", "a/b/c/d/e/y.ts", "a/b/c/d/f/z.ts"]);
    const abcd = root.children[0]!;
    expect(abcd.label).toBe("a/b/c/d");
    expect(abcd.children.map((c) => c.depth)).toEqual([5, 5]);
  });

  test("a 10,000-level chain does not overflow the stack", () => {
    const deep = Array.from({ length: 10_000 }, (_, i) => `d${i}`).join("/");
    const root = build([`${deep}/x.ts`]);
    expect(root.children[0]!.folders).toHaveLength(10_000);
  });
});
