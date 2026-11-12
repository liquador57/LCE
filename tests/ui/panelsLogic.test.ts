import { describe, expect, test } from "vitest";
import {
  breadcrumbSegments,
  countSignals,
  countsText,
  describeTarget,
  fileSignalRows,
  formatSize,
  roomSignalRows,
  sliceCode,
  CODE_LINE_LIMIT,
  LEGEND_ENTRIES,
} from "../../src/ui/panelsLogic";
import type { Level } from "../../src/ui/explorer";
import type { Feature } from "../../src/signals/signals";

describe("formatSize", () => {
  test("uses B, KB, MB, GB with one decimal above bytes", () => {
    expect(formatSize(0)).toBe("0 B");
    expect(formatSize(999)).toBe("999 B");
    expect(formatSize(1024)).toBe("1.0 KB");
    expect(formatSize(1536)).toBe("1.5 KB");
    expect(formatSize(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatSize(3 * 1024 ** 3)).toBe("3.0 GB");
  });
  test("never shows 1024.0 of a smaller unit", () => {
    expect(formatSize(1024 * 1024 - 1)).toBe("1.0 MB");
  });
});

describe("breadcrumbSegments", () => {
  const overview: Level = { kind: "overview" };
  const room: Level = { kind: "room", roomId: "src/util" };
  const file: Level = { kind: "file", roomId: "src/util", path: "src/util/strings.ts" };

  test("overview is just the repo name", () => {
    expect(breadcrumbSegments("sample-repo", [overview])).toEqual([{ label: "sample-repo", depth: 0 }]);
  });
  test("one segment per level, file shown by its base name", () => {
    expect(breadcrumbSegments("sample-repo", [overview, room, file])).toEqual([
      { label: "sample-repo", depth: 0 },
      { label: "src/util", depth: 1 },
      { label: "strings.ts", depth: 2 },
    ]);
  });
  test("the root room gets a readable label", () => {
    expect(breadcrumbSegments("r", [overview, { kind: "room", roomId: "" }])[1]?.label).toBe("(root folder)");
  });
});

describe("sliceCode", () => {
  test("splits on LF and CRLF and ignores one trailing newline", () => {
    expect(sliceCode("a\r\nb\nc\n")).toEqual({ lines: ["a", "b", "c"], total: 3, truncated: false });
  });
  test("empty text has no lines", () => {
    expect(sliceCode("")).toEqual({ lines: [], total: 0, truncated: false });
  });
  test("keeps only the first CODE_LINE_LIMIT lines", () => {
    const text = Array.from({ length: CODE_LINE_LIMIT + 7 }, (_, i) => `l${i + 1}`).join("\n");
    const s = sliceCode(text);
    expect(s.lines).toHaveLength(CODE_LINE_LIMIT);
    expect(s.total).toBe(CODE_LINE_LIMIT + 7);
    expect(s.truncated).toBe(true);
    expect(CODE_LINE_LIMIT).toBe(5000);
  });
});

describe("describeTarget", () => {
  test("folder: counts, size, merged folders listed", () => {
    const d = describeTarget({ kind: "folder", path: "src", folders: ["src", "src/a"], fileCount: 4, bytes: 2048 });
    expect(d.title).toBe("src");
    expect(d.rows).toEqual([
      ["Folders", "2 (src, src/a)"],
      ["Files", "4"],
      ["Size", "2.0 KB"],
    ]);
  });
  test("a single folder does not list itself", () => {
    const d = describeTarget({ kind: "folder", path: "src", folders: ["src"], fileCount: 1, bytes: 10 });
    expect(d.rows[0]).toEqual(["Folders", "1"]);
  });
  test("file: size and extension", () => {
    const d = describeTarget({ kind: "file", path: "a/b.ts", size: 100, ext: "ts" });
    expect(d.title).toBe("a/b.ts");
    expect(d.rows).toEqual([
      ["Size", "100 B"],
      ["Extension", "ts"],
    ]);
  });
  test("file without extension", () => {
    expect(describeTarget({ kind: "file", path: "Makefile", size: 1, ext: "" }).rows[1]).toEqual(["Extension", "none"]);
  });
  test("labyrinth uses the sealed wording", () => {
    const d = describeTarget({ kind: "labyrinth", path: "node_modules", fileCount: 12, bytes: 3 * 1024 * 1024 });
    expect(d.note).toBe("Sealed labyrinth — 12 files, 3.0 MB (dependency/build folder, not expanded)");
  });
  test("the repo root has a readable title", () => {
    expect(describeTarget({ kind: "folder", path: "", folders: [""], fileCount: 1, bytes: 1 }).title).toBe("(root folder)");
  });
});

describe("LEGEND_ENTRIES", () => {
  test("has one row for every glyph kind", () => {
    expect(LEGEND_ENTRIES.map((e) => e.kind).sort()).toEqual(
      ["boss", "chest", "exit", "ghost", "glow", "labyrinth", "lectern", "monster", "trap"],
    );
  });
});

describe("signal rows", () => {
  const features: Record<string, Feature[]> = {
    "src/a.ts": [{ kind: "boss", tier: 1 }, { kind: "trap", count: 3 }, { kind: "monster" }],
    "src/b.ts": [{ kind: "glow" }],
    "src/c.ts": [{ kind: "cobweb" }, { kind: "boss", tier: 3 }],
    "other/d.ts": [{ kind: "trap", count: 5 }],
    node_modules: [{ kind: "labyrinth", fileCount: 2, bytes: 3 }],
  };

  test("countSignals tallies one room's folders only (traps count markers)", () => {
    expect(countSignals(features, ["src"])).toEqual({ bosses: 2, traps: 3, monsters: 1, recent: 1, cobwebs: 1 });
    expect(countSignals(features, ["other", "src"]).traps).toBe(8);
    expect(countSignals(features, ["nowhere"])).toEqual({ bosses: 0, traps: 0, monsters: 0, recent: 0, cobwebs: 0 });
  });
  test("countsText has the exact wording", () => {
    expect(countsText({ bosses: 2, traps: 3, monsters: 1, recent: 1, cobwebs: 0 })).toBe(
      "Bosses: 2 · Traps: 3 · Monsters: 1 · Recent: 1 · Cobwebs: 0",
    );
  });
  test("roomSignalRows: counts row, then one row per repo note", () => {
    expect(roomSignalRows(features, ["other"], [])).toEqual([["Signals", "Bosses: 0 · Traps: 5 · Monsters: 0 · Recent: 0 · Cobwebs: 0"]]);
    expect(roomSignalRows(features, ["other"], ["no tests found"])[1]).toEqual(["Note", "no tests found"]);
  });
  test("fileSignalRows: one row per feature with its explanation", () => {
    const node = { path: "src/a.ts", type: "file", size: 2048, ext: "ts" } as const;
    expect(fileSignalRows(features["src/a.ts"] as Feature[], node)).toEqual([
      ["Boss", "Large file: in the top 1% of text files by size (2.0 KB)."],
      ["Trap", "3 TODO/FIXME marker(s) in this file."],
      ["Monster", "No matching test file found by name (e.g. a.test.ts)."],
    ]);
    expect(fileSignalRows([], node)).toEqual([]);
  });
});
