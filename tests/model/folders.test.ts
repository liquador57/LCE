import { describe, expect, it } from "vitest";
import { DEFAULT_COLLAPSED, buildFolderTree } from "../../src/model/folders";
import type { FolderNode } from "../../src/model/folders";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";
import { bestOfMs } from "../helpers/timing";

const local = { kind: "local", name: "t" } as const;

function find(root: FolderNode, path: string): FolderNode | undefined {
  const stack = [root];
  while (stack.length > 0) {
    const n = stack.pop() as FolderNode;
    if (n.path === path) return n;
    stack.push(...n.children);
  }
  return undefined;
}

describe("buildFolderTree", () => {
  it("root totals equal the number of file nodes in the fixture", () => {
    const tree = normalize(fixtureEntries(), local);
    const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "sample");
    const files = tree.nodes.filter((n) => n.type !== "dir");
    expect(root.path).toBe("");
    expect(root.name).toBe("sample");
    expect(root.fileCount).toBe(files.length);
    expect(root.bytes).toBe(files.reduce((s, n) => s + n.size, 0));
  });

  it("collapses node_modules into one childless collapsed folder with correct totals", () => {
    const tree = normalize(fixtureEntries(), local);
    const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "sample");
    const nm = find(root, "node_modules");
    expect(nm?.collapsed).toBe(true);
    expect(nm?.children).toEqual([]);
    expect(nm?.files).toEqual([]);
    const inside = tree.nodes.filter((n) => n.type !== "dir" && n.path.startsWith("node_modules/"));
    expect(inside.length).toBeGreaterThan(0);
    expect(nm?.fileCount).toBe(inside.length);
    expect(nm?.bytes).toBe(inside.reduce((s, n) => s + n.size, 0));
    expect(find(root, "node_modules/left-pad")).toBeUndefined();
  });

  it("collapses nested collapsed folder names and sorts children and files", () => {
    const tree = normalize(
      [
        { path: "pkg/b.ts", kind: "file", size: 5 },
        { path: "pkg/a.ts", kind: "file", size: 7 },
        { path: "pkg/dist/x/y.js", kind: "file", size: 100 },
        { path: "pkg/dist/z.js", kind: "file", size: 1 },
        { path: "pkg/app/m.ts", kind: "file", size: 2 },
        { path: "top.md", kind: "file", size: 3 },
      ],
      local,
    );
    const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "r");
    const pkg = find(root, "pkg") as FolderNode;
    expect(pkg.children.map((c) => c.path)).toEqual(["pkg/app", "pkg/dist"]);
    expect(pkg.files.map((f) => f.path)).toEqual(["pkg/a.ts", "pkg/b.ts"]);
    const dist = find(root, "pkg/dist") as FolderNode;
    expect(dist.collapsed).toBe(true);
    expect(dist.name).toBe("dist");
    expect(dist.children).toEqual([]);
    expect(dist.fileCount).toBe(2);
    expect(dist.bytes).toBe(101);
    expect(pkg.fileCount).toBe(5);
    expect(root.files.map((f) => f.path)).toEqual(["top.md"]);
    expect(root.fileCount).toBe(6);
  });

  it("the outermost collapsed folder wins over a nested one", () => {
    const tree = normalize([{ path: "vendor/node_modules/a.js", kind: "file", size: 4 }], local);
    const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "r");
    expect(root.children.map((c) => c.path)).toEqual(["vendor"]);
    expect(root.children[0]?.fileCount).toBe(1);
  });

  it("builds a 2,000-deep chain without throwing", () => {
    const parts = Array.from({ length: 2000 }, (_, i) => `d${i}`);
    const tree = normalize([{ path: `${parts.join("/")}/leaf.txt`, kind: "file", size: 9 }], local);
    const root = buildFolderTree(tree, DEFAULT_COLLAPSED, "deep");
    expect(root.fileCount).toBe(1);
    expect(root.bytes).toBe(9);
  });

  it("empty tree gives just a root", () => {
    const root = buildFolderTree(normalize([], local), DEFAULT_COLLAPSED, "empty");
    expect(root).toEqual({
      path: "",
      name: "empty",
      files: [],
      children: [],
      fileCount: 0,
      bytes: 0,
      collapsed: false,
    });
  });
});

describe("makeSyntheticTree", () => {
  it("is deterministic and has the promised shape", () => {
    const a = makeSyntheticTree(1000, "s");
    expect(makeSyntheticTree(1000, "s")).toEqual(a);
    expect(makeSyntheticTree(1000, "other")).not.toEqual(a);
    const files = a.nodes.filter((n) => n.type === "file");
    expect(files.length).toBe(1000);
    expect(files.filter((n) => n.path.startsWith("node_modules/")).length).toBe(100);
    const depth = Math.max(...a.nodes.map((n) => n.path.split("/").length));
    expect(depth).toBeLessThanOrEqual(10);
  });

  it("builds 100,000 files quickly", () => {
    const t = makeSyntheticTree(100_000, "perf");
    expect(t.nodes.length).toBeGreaterThan(100_000);
    // Target 1 s; allow 4x headroom.
    expect(bestOfMs(() => void makeSyntheticTree(100_000, "perf"), 3)).toBeLessThan(4000);
  }, 30_000); // four 100k builds: more than Vitest's 5 s default when the suite runs in parallel
});
