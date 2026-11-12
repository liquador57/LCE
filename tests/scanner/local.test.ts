import { describe, expect, it } from "vitest";
import { readDirectoryHandle, readFileList } from "../../src/scanner/local";
import type { DirHandleLike, FileHandleLike } from "../../src/scanner/local";

const T = 1700000000000;

function fileH(name: string, content = "x", fail = false): FileHandleLike {
  return {
    kind: "file",
    name,
    getFile: async () => {
      if (fail) throw new Error("NotAllowedError");
      return new File([content], name, { lastModified: T });
    },
  };
}

function dirH(name: string, children: Array<DirHandleLike | FileHandleLike>): DirHandleLike {
  return {
    kind: "directory",
    name,
    async *values() {
      for (const c of children) yield c;
    },
  };
}

function withPath(path: string, content = "x"): File {
  const f = new File([content], path.split("/").pop() as string, { lastModified: T });
  Object.defineProperty(f, "webkitRelativePath", { value: path });
  return f;
}

describe("readDirectoryHandle", () => {
  it("walks all paths without the root name and records size/modified", async () => {
    const root = dirH("myrepo", [
      fileH("README.md", "hello"),
      dirH("src", [fileH("a.ts", "abc"), dirH("deep", [fileH("b.ts")])]),
    ]);
    const { entries, files, skipped } = await readDirectoryHandle(root);
    const byPath = new Map(entries.map((e) => [e.path, e]));
    expect([...byPath.keys()].sort()).toEqual(
      ["README.md", "src", "src/a.ts", "src/deep", "src/deep/b.ts"].sort(),
    );
    expect(byPath.get("src")?.kind).toBe("dir");
    expect(byPath.get("src/a.ts")).toMatchObject({ kind: "file", size: 3, modified: T });
    expect([...files.keys()].sort()).toEqual(["README.md", "src/a.ts", "src/deep/b.ts"]);
    expect(skipped).toBe(0);
  });

  it("skips and counts entries that throw", async () => {
    const root = dirH("r", [fileH("ok.ts"), fileH("bad.ts", "x", true)]);
    const { entries, skipped } = await readDirectoryHandle(root);
    expect(entries.map((e) => e.path)).toEqual(["ok.ts"]);
    expect(skipped).toBe(1);
  });

  it("does not throw on a 2,000-deep chain", async () => {
    let node: DirHandleLike = dirH("d1999", [fileH("leaf.ts")]);
    for (let i = 1998; i >= 0; i--) node = dirH(`d${i}`, [node]);
    const { entries } = await readDirectoryHandle(node);
    expect(entries.length).toBe(2000); // 1999 nested dirs + leaf file
  });
});

describe("readFileList", () => {
  it("strips the top folder and reports rootName", () => {
    const { entries, files, rootName, skipped } = readFileList([
      withPath("myrepo/src/a.ts", "abc"),
      withPath("myrepo/README.md"),
    ]);
    expect(rootName).toBe("myrepo");
    expect(skipped).toBe(0);
    expect(entries.map((e) => e.path).sort()).toEqual(["README.md", "src", "src/a.ts"]);
    expect(entries.find((e) => e.path === "src/a.ts")).toMatchObject({ size: 3, modified: T });
    expect([...files.keys()].sort()).toEqual(["README.md", "src/a.ts"]);
  });

  it("handles an empty list and files without a relative path", () => {
    expect(readFileList([]).rootName).toBe("");
    const f = new File(["x"], "lone.txt", { lastModified: T });
    const r = readFileList([f]);
    expect(r.entries.map((e) => e.path)).toEqual(["lone.txt"]);
  });
});
