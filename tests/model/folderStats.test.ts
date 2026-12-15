import { describe, expect, test } from "vitest";
import type { FileNode } from "../../src/core/types";
import { cardStats } from "../../src/model/folderStats";
import { DEFAULT_COLLAPSED, buildFolderTree, type FolderNode } from "../../src/model/folders";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";

const tree = normalize(fixtureEntries(), { kind: "local", name: "sample" });
const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "sample");
const find = (path: string): FolderNode => {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop() as FolderNode;
    if (n.path === path) return n;
    stack.push(...n.children);
  }
  throw new Error(path);
};
const file = (path: string): FileNode => ({
  path,
  type: "file",
  size: 1,
  ext: path.split(".").pop() ?? "",
});

describe("cardStats", () => {
  test("a folder of TypeScript files", () => {
    const s = cardStats(find("src/app/ui"), 0);
    expect(s.directFiles).toBe(2);
    expect(s.byCategory).toEqual([["ts", 2]]);
    expect(s.subfolders).toBe(0);
  });

  test("root totals cover the whole tree", () => {
    const s = cardStats(root, root.children.length);
    expect(s.totalFiles).toBe(tree.nodes.filter((n) => n.type !== "dir").length);
    expect(s.subfolders).toBe(root.children.length);
  });

  test("most files first; ties in category order", () => {
    const f: FolderNode = {
      path: "x",
      name: "x",
      files: [file("x/a.md"), file("x/b.css"), file("x/c.ts"), file("x/d.css"), file("x/e.md")],
      children: [],
      fileCount: 5,
      bytes: 5,
      collapsed: false,
    };
    expect(cardStats(f, 0).byCategory).toEqual([
      ["style", 2],
      ["docs", 2],
      ["ts", 1],
    ]);
  });

  test("a collapsed folder lists nothing but keeps its totals", () => {
    const nm = find("node_modules");
    const s = cardStats(nm, 0);
    expect(s.directFiles).toBe(0);
    expect(s.byCategory).toEqual([]);
    expect(s.totalFiles).toBe(nm.fileCount);
    expect(s.totalFiles).toBeGreaterThan(0);
  });
});
