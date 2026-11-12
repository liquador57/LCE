import { describe, expect, test } from "vitest";
import {
  BINARY_EXTS,
  isBinary,
  isProbablyText,
  scanText,
  selectScanTargets,
} from "../../src/scanner/contentScan";
import { isInLabyrinth } from "../../src/core/labyrinths";
import { normalize } from "../../src/scanner/normalize";
import type { FileNode, SourceRef } from "../../src/core/types";
import { fixtureEntries } from "../helpers/fixture";

const local: SourceRef = { kind: "local", name: "sample-repo" };
const tree = () => normalize(fixtureEntries(), local);
const node = (path: string, ext: string, type: FileNode["type"] = "file"): FileNode => ({
  path,
  type,
  size: 1,
  ext,
});

describe("scanText", () => {
  test("finds uppercase whole-word tags with 1-based lines", () => {
    expect(scanText("a\n// TODO x\nFIXME\ntodo")).toEqual({
      lines: 4,
      todos: [
        { line: 2, tag: "TODO" },
        { line: 3, tag: "FIXME" },
      ],
    });
  });
  test("todos / TODOS do not match; HACK and XXX do", () => {
    expect(scanText("todos TODOS\nHACK XXX").todos).toEqual([
      { line: 2, tag: "HACK" },
      { line: 2, tag: "XXX" },
    ]);
  });
  test("two tags on one line give two entries in column order", () => {
    expect(scanText("FIXME then TODO").todos).toEqual([
      { line: 1, tag: "FIXME" },
      { line: 1, tag: "TODO" },
    ]);
  });
  test("CRLF counts lines like LF", () => {
    expect(scanText("a\r\nTODO\r\nb")).toEqual(scanText("a\nTODO\nb"));
    expect(scanText("a\r\nTODO\r\nb").lines).toBe(3);
  });
  test("empty string has 0 lines; one trailing break does not add a line", () => {
    expect(scanText("")).toEqual({ lines: 0, todos: [] });
    expect(scanText("a\n").lines).toBe(1);
    expect(scanText("a\nb").lines).toBe(2);
    expect(scanText("a\n\n").lines).toBe(2);
  });
});

describe("isBinary", () => {
  test("PNG header is binary", () => {
    expect(
      isBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])),
    ).toBe(true);
  });
  test("plain text is not; NUL after 8 KB is ignored", () => {
    expect(isBinary(new TextEncoder().encode("hello"))).toBe(false);
    const big = new Uint8Array(9000).fill(65);
    big[8192] = 0;
    expect(isBinary(big)).toBe(false);
    big[8191] = 0;
    expect(isBinary(big)).toBe(true);
  });
});

describe("isProbablyText", () => {
  test("by type and extension", () => {
    expect(BINARY_EXTS.has("png")).toBe(true);
    expect(isProbablyText(node("a.png", "png"))).toBe(false);
    expect(isProbablyText(node("a.ts", "ts"))).toBe(true);
    expect(isProbablyText(node("Makefile", ""))).toBe(true);
    expect(isProbablyText(node("src", "", "dir"))).toBe(false);
    expect(isProbablyText(node("l", "", "link"))).toBe(false);
  });
});

describe("isInLabyrinth", () => {
  test("matches folder segments only, case-sensitively", () => {
    expect(isInLabyrinth("node_modules/a/b.js")).toBe(true);
    expect(isInLabyrinth("src/vendor/x.c")).toBe(true);
    expect(isInLabyrinth("src/node_modules")).toBe(false); // file name itself
    expect(isInLabyrinth("Node_Modules/x.js")).toBe(false);
    expect(isInLabyrinth("a/b.js", ["a"])).toBe(true);
  });
});

describe("selectScanTargets", () => {
  test("picks outlined-language files by size desc, never node_modules", () => {
    const picked = selectScanTargets(tree(), { maxFiles: 3, maxBytes: 1e9 });
    expect(picked).toEqual(["src/util/strings.ts", "src/app/main.ts", "src/app/ui/greet.ts"]);
    const all = selectScanTargets(tree(), { maxFiles: 1000, maxBytes: 1e9 });
    expect(all.some((p) => p.startsWith("node_modules/"))).toBe(false);
    expect(all).not.toContain("assets/logo.png");
    // Non-outlined text files come after every outlined one.
    expect(all.indexOf("README.md")).toBeGreaterThan(all.indexOf("tests/strings.test.ts"));
  });
  test("byte budget is never exceeded; oversized files are skipped, not fatal", () => {
    const t = tree();
    const sizes = new Map(t.nodes.map((n) => [n.path, n.size]));
    const picked = selectScanTargets(t, { maxFiles: 1000, maxBytes: 150 });
    const total = picked.reduce((s, p) => s + (sizes.get(p) as number), 0);
    expect(total).toBeLessThanOrEqual(150);
    expect(picked).not.toContain("src/util/strings.ts"); // 237 bytes: skipped
    expect(picked).toContain("src/app/main.ts"); // 100 bytes still fits
  });
  test("ties break by comparePaths", () => {
    const t = normalize(
      [
        { path: "b.ts", kind: "file", size: 5 },
        { path: "a.ts", kind: "file", size: 5 },
      ],
      local,
    );
    expect(selectScanTargets(t, { maxFiles: 5, maxBytes: 100 })).toEqual(["a.ts", "b.ts"]);
  });
  test("labyrinthNames override: a custom folder is excluded and node_modules is no longer special", () => {
    const t = tree();
    const custom = selectScanTargets(t, { maxFiles: 1000, maxBytes: 1e9 }, ["util"]);
    expect(custom.some((p) => p.startsWith("src/util/"))).toBe(false);
    expect(custom).toContain("node_modules/left-pad/index.js");
  });
  test("maxFileBytes drops files above the per-file cap", () => {
    const picked = selectScanTargets(tree(), { maxFiles: 1000, maxBytes: 1e9, maxFileBytes: 150 });
    expect(picked).not.toContain("src/util/strings.ts"); // 237 bytes
    expect(picked).toContain("src/app/main.ts");
  });
});
