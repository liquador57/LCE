import { describe, expect, test } from "vitest";
import type { FileNode, FileTree, RawEntry } from "../../src/core/types";
import { normalize } from "../../src/scanner/normalize";
import type { ScanResults } from "../../src/scanner/contentScan";
import {
  computeFeatures,
  explainFeature,
  hasMatchingTest,
  isTestFile,
  roomNotes,
  type Feature,
} from "../../src/signals/signals";

const DAY = 86_400_000;
const NOW = 1_700_000_000_000;

const local = (entries: RawEntry[]): FileTree => normalize(entries, { kind: "local", name: "t" });
const file = (path: string, size = 10, modified?: number): RawEntry =>
  modified === undefined ? { path, kind: "file", size } : { path, kind: "file", size, modified };
const kinds = (fs: Feature[] | undefined): string[] => (fs ?? []).map((f) => f.kind);

describe("bosses", () => {
  // 1,000 text files of distinct sizes (1..1000 bytes), named so path order matches size order.
  const entries = Array.from({ length: 1000 }, (_, i) =>
    file(`d/f${String(i).padStart(4, "0")}.txt`, i + 1),
  );
  const features = computeFeatures(local(entries), {}, NOW);
  const tiers = Object.values(features).flatMap((fs) =>
    fs.filter((f) => f.kind === "boss").map((f) => (f as { tier: number }).tier),
  );

  test("1,000 text files give 10 tier-1, 40 tier-2, 50 tier-3 bosses", () => {
    expect(tiers.filter((t) => t === 1)).toHaveLength(10);
    expect(tiers.filter((t) => t === 2)).toHaveLength(40);
    expect(tiers.filter((t) => t === 3)).toHaveLength(50);
  });

  test("the biggest files get the biggest tiers", () => {
    expect(features["d/f0999.txt"]).toEqual([{ kind: "boss", tier: 1 }]);
    expect(features["d/f0990.txt"]).toEqual([{ kind: "boss", tier: 1 }]);
    expect(features["d/f0989.txt"]).toEqual([{ kind: "boss", tier: 2 }]);
    expect(features["d/f0950.txt"]).toEqual([{ kind: "boss", tier: 2 }]);
    expect(features["d/f0949.txt"]).toEqual([{ kind: "boss", tier: 3 }]);
    expect(features["d/f0900.txt"]).toEqual([{ kind: "boss", tier: 3 }]);
    expect(features["d/f0899.txt"]).toBeUndefined();
  });

  test("equal sizes are ranked by path (code-unit order)", () => {
    const tree = local(
      Array.from({ length: 100 }, (_, i) => file(`f${String(i).padStart(3, "0")}.txt`, 5)),
    );
    const f = computeFeatures(tree, {}, NOW);
    expect(f["f000.txt"]).toEqual([{ kind: "boss", tier: 1 }]);
    expect(f["f001.txt"]).toEqual([{ kind: "boss", tier: 2 }]);
  });

  test("a small repo still gets one tier-1 boss (n >= 5)", () => {
    const tree = local(Array.from({ length: 7 }, (_, i) => file(`f${i}.txt`, 10 + i)));
    expect(computeFeatures(tree, {}, NOW)).toEqual({ "f6.txt": [{ kind: "boss", tier: 1 }] });
  });

  test("fewer than 5 text files: no boss", () => {
    const tree = local(Array.from({ length: 4 }, (_, i) => file(`f${i}.txt`, 10 + i)));
    expect(computeFeatures(tree, {}, NOW)).toEqual({});
  });

  test("binary files and empty files are never bosses", () => {
    const entries = [
      file("huge.png", 9_000_000),
      file("empty.txt", 0),
      ...Array.from({ length: 10 }, (_, i) => file(`f${i}.txt`, 10 + i)),
    ];
    const f = computeFeatures(local(entries), {}, NOW);
    expect(f["huge.png"]).toBeUndefined();
    expect(f["empty.txt"]).toBeUndefined();
    expect(f["f9.txt"]).toEqual([{ kind: "boss", tier: 1 }]);
  });

  test("labyrinth files never become bosses (and do not count towards the ranking)", () => {
    const entries = [
      file("node_modules/big/index.js", 99_999_999),
      ...Array.from({ length: 10 }, (_, i) => file(`f${i}.txt`, 10 + i)),
    ];
    const f = computeFeatures(local(entries), {}, NOW);
    expect(f["node_modules/big/index.js"]).toBeUndefined();
    expect(f["f9.txt"]).toEqual([{ kind: "boss", tier: 1 }]);
  });
});

describe("traps", () => {
  test("a file with TODOs gets a trap with the marker count", () => {
    const scan: ScanResults = {
      "a.txt": {
        lines: 3,
        todos: [
          { line: 1, tag: "TODO" },
          { line: 3, tag: "FIXME" },
        ],
      },
      "b.txt": { lines: 3, todos: [] },
    };
    const f = computeFeatures(local([file("a.txt"), file("b.txt")]), scan, NOW);
    expect(f["a.txt"]).toEqual([{ kind: "trap", count: 2 }]);
    expect(f["b.txt"]).toBeUndefined();
  });
});

describe("isTestFile", () => {
  test.each([
    "a.test.ts",
    "a.spec.js",
    "test_a.py",
    "a_test.py",
    "a_test.go",
    "ATest.java",
    "ATests.cs",
    "tests/x.ts",
    "__tests__/x.js",
    "src/test/x.ts",
    // Folder names match in any letter case (.NET uses `Tests/`), and spec folders count (Ruby, JS).
    "Tests/FooTests.cs",
    "Tests/Foo.cs",
    "src/Test/x.cs",
    "__TESTS__/x.js",
    "spec/foo_spec.rb",
    "spec/models/user.rb",
    "Specs/x.rb",
  ])("%s is a test file", (p) => expect(isTestFile(p)).toBe(true));
  test.each([
    "contest.ts",
    "latest.md",
    "src/a.ts",
    "README.md",
    "attest/x.ts",
    "inspector/x.ts",
    "specimen/x.ts",
    "spec.ts",
  ])("%s is not", (p) => expect(isTestFile(p)).toBe(false));
});

describe("hasMatchingTest", () => {
  test("matches by base name, ignoring directories and extensions", () => {
    const names = new Set(["a", "b"]);
    expect(hasMatchingTest("src/a.ts", names)).toBe(true);
    expect(hasMatchingTest("lib/b.py", names)).toBe(true);
    expect(hasMatchingTest("src/c.ts", names)).toBe(false);
  });
});

describe("monsters", () => {
  test("a source file with a matching test has no monster; one without does", () => {
    const tree = local([file("src/a.ts"), file("src/b.ts"), file("tests/a.test.ts")]);
    const f = computeFeatures(tree, {}, NOW);
    expect(kinds(f["src/a.ts"])).not.toContain("monster");
    expect(kinds(f["src/b.ts"])).toContain("monster");
    expect(f["tests/a.test.ts"]).toBeUndefined(); // test files are not monsters
  });

  test("other test naming styles also count as tests", () => {
    const tree = local([
      file("src/a.py", 0),
      file("src/b.go", 0),
      file("src/C.java", 0),
      file("t/test_a.py", 0),
      file("t/b_test.go", 0),
      file("t/CTest.java", 0),
    ]);
    expect(computeFeatures(tree, {}, NOW)).toEqual({});
  });

  test("a repo with no tests has no monsters and a note", () => {
    const tree = local([file("src/a.ts"), file("src/b.ts")]);
    expect(computeFeatures(tree, {}, NOW)).toEqual({});
    expect(roomNotes(tree)).toEqual(["no tests found"]);
  });

  test("a repo with tests has no note", () => {
    expect(roomNotes(local([file("src/a.ts"), file("a.test.ts")]))).toEqual([]);
  });

  test("non-source files and labyrinth files are never monsters", () => {
    const tree = local([file("README.md"), file("node_modules/x/y.js"), file("a.test.ts")]);
    const f = computeFeatures(tree, {}, NOW);
    expect(f["README.md"]).toBeUndefined();
    expect(f["node_modules/x/y.js"]).toBeUndefined();
  });
});

describe("age signals", () => {
  const tree = local([
    file("fresh.txt", 0, NOW - 14 * DAY),
    file("stale.txt", 0, NOW - 15 * DAY),
    file("old.txt", 0, NOW - 365 * DAY),
    file("almost.txt", 0, NOW - 364 * DAY),
    file("unknown.txt", 0),
  ]);
  const f = computeFeatures(tree, {}, NOW);
  test("glow within 14 days, cobweb from 365 days, nothing between", () => {
    expect(f["fresh.txt"]).toEqual([{ kind: "glow" }]);
    expect(f["old.txt"]).toEqual([{ kind: "cobweb" }]);
    expect(f["stale.txt"]).toBeUndefined();
    expect(f["almost.txt"]).toBeUndefined();
  });
  test("no modified time: neither", () => {
    expect(f["unknown.txt"]).toBeUndefined();
  });
  test("a GitHub tree (no modified times) never glows or gets cobwebs", () => {
    const gh = normalize([file("a.txt"), file("b.txt")], {
      kind: "github",
      owner: "o",
      repo: "r",
      sha: "s",
    });
    expect(computeFeatures(gh, {}, NOW)).toEqual({});
  });
});

describe("labyrinths", () => {
  test("a dependency folder is keyed by its path with file count and bytes", () => {
    const tree = local([
      file("node_modules/a/i.js", 100),
      file("node_modules/b/i.js", 50),
      file("src/node_modules/z.js", 7),
      file("src/a.ts"),
    ]);
    const f = computeFeatures(tree, {}, NOW);
    expect(f["node_modules"]).toEqual([{ kind: "labyrinth", fileCount: 2, bytes: 150 }]);
    expect(f["src/node_modules"]).toEqual([{ kind: "labyrinth", fileCount: 1, bytes: 7 }]);
  });
  test("a labyrinth nested inside another is not reported separately", () => {
    const f = computeFeatures(local([file("vendor/node_modules/x.js", 5)]), {}, NOW);
    expect(Object.keys(f)).toEqual(["vendor"]);
  });
});

describe("feature order", () => {
  test("boss, trap, monster, glow order per file", () => {
    const entries = [
      file("a.ts", 100, NOW),
      file("tests/b.test.ts", 1),
      ...Array.from({ length: 5 }, (_, i) => file(`n${i}.txt`, 1)),
    ];
    const scan: ScanResults = { "a.ts": { lines: 1, todos: [{ line: 1, tag: "TODO" }] } };
    expect(kinds(computeFeatures(local(entries), scan, NOW)["a.ts"])).toEqual([
      "boss",
      "trap",
      "monster",
      "glow",
    ]);
  });
});

describe("explainFeature", () => {
  const node = (over: Partial<FileNode> = {}): FileNode => ({
    path: "src/app.ts",
    type: "file",
    size: 1_258_291,
    ext: "ts",
    ...over,
  });
  test("boss texts name the tier percentage and size", () => {
    expect(explainFeature({ kind: "boss", tier: 1 }, node())).toBe(
      "Large file: in the top 1% of text files by size (1.2 MB).",
    );
    expect(explainFeature({ kind: "boss", tier: 2 }, node())).toBe(
      "Large file: in the top 5% of text files by size (1.2 MB).",
    );
    expect(explainFeature({ kind: "boss", tier: 3 }, node())).toBe(
      "Large file: in the top 10% of text files by size (1.2 MB).",
    );
  });
  test("every other kind", () => {
    expect(explainFeature({ kind: "trap", count: 3 }, node())).toBe(
      "3 TODO/FIXME marker(s) in this file.",
    );
    expect(explainFeature({ kind: "monster" }, node())).toBe(
      "No matching test file found by name (e.g. app.test.ts).",
    );
    expect(explainFeature({ kind: "glow" }, node())).toBe(
      "Modified in the last 14 days (file modified time, not git history).",
    );
    expect(explainFeature({ kind: "cobweb" }, node())).toBe(
      "Not modified for over a year (file modified time, not git history).",
    );
    expect(
      explainFeature(
        { kind: "labyrinth", fileCount: 12, bytes: 2048 },
        node({ path: "node_modules", type: "dir" }),
      ),
    ).toBe("Dependency/build folder with 12 files (2.0 KB), kept sealed.");
  });
  test("non-empty for each kind", () => {
    const all: Feature[] = [
      { kind: "boss", tier: 1 },
      { kind: "trap", count: 1 },
      { kind: "monster" },
      { kind: "glow" },
      { kind: "cobweb" },
      { kind: "labyrinth", fileCount: 1, bytes: 1 },
    ];
    for (const f of all) expect(explainFeature(f, node()).length).toBeGreaterThan(0);
  });
});

describe("custom labyrinth names", () => {
  const tree = local([
    file("lib/a.js", 5),
    file("lib/b/c.js", 7),
    file("node_modules/x/y.js", 9),
    file("src/m.js", 3),
  ]);

  test("a name outside the default list seals that folder", () => {
    const f = computeFeatures(tree, {}, NOW, ["lib"]);
    expect(f["lib"]).toEqual([{ kind: "labyrinth", fileCount: 2, bytes: 12 }]);
    expect(f["node_modules"]).toBeUndefined(); // not in the override list
  });

  test("the default list still applies when no names are given", () => {
    expect(computeFeatures(tree, {}, NOW)["node_modules"]).toEqual([
      { kind: "labyrinth", fileCount: 1, bytes: 9 },
    ]);
  });

  test("files inside an overridden labyrinth do not count for the no-tests note", () => {
    const t = local([file("lib/a.test.js", 1), file("src/m.js", 3)]);
    expect(roomNotes(t)).toEqual([]);
    expect(roomNotes(t, ["lib"])).toEqual(["no tests found"]);
  });
});
