import { describe, expect, test } from "vitest";
import {
  CODE_LINE_LIMIT,
  LINE_CHAR_LIMIT,
  clipLine,
  formatSize,
  sliceCode,
} from "../../src/ui/panelsLogic";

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

describe("sliceCode", () => {
  test("splits on LF and CRLF and ignores one trailing newline", () => {
    expect(sliceCode("a\r\nb\nc\n")).toEqual({
      lines: ["a", "b", "c"],
      total: 3,
      truncated: false,
    });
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

describe("clipLine", () => {
  test("short lines are untouched", () => {
    expect(clipLine("const a = 1;")).toBe("const a = 1;");
    expect(clipLine("x".repeat(LINE_CHAR_LIMIT))).toBe("x".repeat(LINE_CHAR_LIMIT));
  });
  test("a long line is cut to the limit and ends with an ellipsis", () => {
    const out = clipLine("x".repeat(LINE_CHAR_LIMIT + 500));
    expect(out).toBe("x".repeat(LINE_CHAR_LIMIT) + "…");
  });
  test("never cuts a surrogate pair in half", () => {
    // 1999 ASCII chars then an emoji (two UTF-16 units) straddling the limit.
    const out = clipLine("x".repeat(LINE_CHAR_LIMIT - 1) + "😀" + "y".repeat(10));
    expect(out).toBe("x".repeat(LINE_CHAR_LIMIT - 1) + "…");
  });
});
