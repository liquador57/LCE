import { describe, expect, test } from "vitest";
import {
  breadcrumbSegments,
  describeTarget,
  formatSize,
  sliceCode,
  CODE_LINE_LIMIT,
  LEGEND_ENTRIES,
} from "../../src/ui/panelsLogic";
import type { Level } from "../../src/ui/explorer";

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
