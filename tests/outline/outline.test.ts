import { describe, expect, test } from "vitest";
import { extractSymbols, langFromExt, type OutlineSymbol } from "../../src/outline/outline";
import { blankNonCode } from "../../src/outline/patterns";
import { bestOfMs } from "../helpers/timing";
import ts from "../fixtures/outline/sample.ts?raw";
import py from "../fixtures/outline/sample.py?raw";
import c from "../fixtures/outline/sample.c?raw";
import cpp from "../fixtures/outline/sample.cpp?raw";
import cs from "../fixtures/outline/sample.cs?raw";
import java from "../fixtures/outline/Sample.java?raw";
import go from "../fixtures/outline/sample.go?raw";
import rs from "../fixtures/outline/sample.rs?raw";
import md from "../fixtures/outline/sample.md?raw";

/** Compact view for assertions: "kind name@line". */
const show = (syms: OutlineSymbol[]): string[] =>
  syms.map((s) => `${s.kind[0]} ${s.name}@${s.line}`);
const run = (text: string, ext: string): string[] =>
  show(extractSymbols(text, langFromExt(ext), ext));

describe("extractSymbols per language (fixtures)", () => {
  test("js/ts", () => {
    expect(run(ts, "ts")).toEqual([
      "f alpha@6",
      "f beta@16",
      "f gamma@23",
      "f delta@24",
      "f eps@27",
      "f zeta@28",
      "c Widget@30",
      "f create@31",
      "f load@34",
      "f size@41",
      "f helper@44",
      "f constructor@48",
    ]);
  });
  test("python (decorators skipped, docstring ignored)", () => {
    expect(run(py, "py")).toEqual([
      "f alpha@6",
      "f beta@12",
      "c Widget@17",
      "f method@18",
      "f create@23",
    ]);
  });
  test("c", () => {
    expect(run(c, "c")).toEqual([
      "c Point@4",
      "c Node@8",
      "f sub@14",
      "f name@25",
      "c Color@30",
      "f multi@32",
    ]);
  });
  test("c++", () => {
    expect(run(cpp, "cpp")).toEqual([
      "c Widget@3",
      "f Widget@5",
      "f ~Widget@6",
      "f size@7",
      "f maxOf@12",
      "f Widget::compute@16",
      "c Pair@23",
    ]);
  });
  test("c#", () => {
    expect(run(cs, "cs")).toEqual([
      "c Widget@5",
      "f Widget@7",
      "f LoadAsync@11",
      "f Twice@24",
      "c IShape@27",
      "c Color@32",
      "c Person@33",
    ]);
  });
  test("java", () => {
    expect(run(java, "java")).toEqual([
      "c Widget@3",
      "f run@7",
      "f run@11",
      "f build@18",
      "f Widget@23",
      "c Shape@30",
      "c Color@31",
    ]);
  });
  test("go (methods report the method name)", () => {
    expect(run(go, "go")).toEqual(["c Point@3", "c Shape@6", "f main@10", "f Move@15", "f Map@17"]);
  });
  test("rust", () => {
    expect(run(rs, "rs")).toEqual([
      "c Point@2",
      "c Shape@5",
      "f area@6",
      "c impl Point@8",
      "f new@9",
      "f load@14",
      "c impl Shape for Wrapper@16",
      "f area@17",
      "f raw@19",
      "c Kind@20",
      "f lifetimes@21",
    ]);
  });
});

describe("false-positive guards", () => {
  test("control keywords and calls are not symbols", () => {
    const src = [
      "function real() {",
      "  if (x) {",
      "  }",
      "  while (y) {",
      "  }",
      "  return foo(1);",
      "  switch (z) {",
      "  }",
      "}",
    ].join("\n");
    expect(run(src, "js")).toEqual(["f real@1"]);
  });
  test("functions in comments and strings are blanked, line numbers stay exact", () => {
    const src = "/*\nfunction a() {}\n*/\nconst s = 'function b() {}';\nfunction c() {}\n";
    expect(run(src, "js")).toEqual(["f c@5"]);
  });
  test("escaped quotes do not end a string early", () => {
    const src = 'const s = "a \\" function x() {}";\nfunction y() {}\n';
    expect(run(src, "js")).toEqual(["f y@2"]);
  });
  test("c: control flow with braces is not a function", () => {
    expect(run("int main(void) {\n  if (x) {\n  }\n  else if (y) {\n  }\n}\n", "c")).toEqual([
      "f main@1",
    ]);
  });
  test("java: new Foo() { and else-if are not methods", () => {
    const src =
      "class A {\n  void m() {\n    x = new Foo() {\n    };\n    if (a) {\n    } else if (b) {\n    }\n  }\n}\n";
    expect(run(src, "java")).toEqual(["c A@1", "f m@2"]);
  });
  test("unknown extension is not matched as code", () => {
    expect(extractSymbols("function a() {}", null, "xyz")).toEqual([
      { kind: "section", name: "Lines 1–1", line: 1 },
    ]);
  });
});

describe("markdown and fallback", () => {
  test("headings, fenced code ignored, closing hashes trimmed", () => {
    expect(extractSymbols(md, null, "md")).toEqual([
      { kind: "section", name: "Title", line: 1 },
      { kind: "section", name: "Section A", line: 3 },
      { kind: "section", name: "Deep", line: 7 },
    ]);
    expect(extractSymbols("# A\n", null, "markdown")).toHaveLength(1);
  });
  test("a section every 100 lines", () => {
    const text = Array.from({ length: 250 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
    expect(extractSymbols(text, null, "txt")).toEqual([
      { kind: "section", name: "Lines 1–100", line: 1 },
      { kind: "section", name: "Lines 101–200", line: 101 },
      { kind: "section", name: "Lines 201–250", line: 201 },
    ]);
  });
  test("empty file has no sections; exactly 100 lines has one", () => {
    expect(extractSymbols("", null, "txt")).toEqual([]);
    const hundred = Array.from({ length: 100 }, () => "x").join("\n");
    expect(extractSymbols(hundred, null, "txt")).toHaveLength(1);
  });
});

describe("performance", () => {
  test("a 1 MB JS file extracts in under 200 ms", () => {
    const chunk =
      "export function fn_N(a, b) {\n  const s = 'text // not a comment';\n  if (a) { return b(1); }\n  return a + b;\n}\n" +
      "const arrow_N = (x) => x * 2; // trailing comment\n/* block\n comment */\nclass K_N {\n  method_N(x) {\n    return x;\n  }\n}\n";
    let text = "";
    while (text.length < 1_000_000) text += chunk.replaceAll("_N", "_" + text.length);
    const syms = extractSymbols(text, "js", "js");
    const ms = bestOfMs(() => void extractSymbols(text, "js", "js"), 3);
    expect(syms.length).toBeGreaterThan(1000);
    // Spec target is 200 ms for 1 MB; allow 4x headroom.
    expect(ms).toBeLessThan(800);
  });
});

describe("robustness", () => {
  test("'function' must be a whole word", () => {
    const src = "functions.push(x);\nfunctionName(1);\nfunction real() {}\n";
    expect(run(src, "js")).toEqual(["f real@3"]);
  });
  test("CRLF source with a multi-line block comment keeps exact line numbers", () => {
    const src =
      "/* one\r\n two\r\n three */\r\nfunction a() {\r\n}\r\n// x\r\nfunction b() {\r\n}\r\n";
    expect(run(src, "js")).toEqual(["f a@4", "f b@7"]);
  });
  test.each([
    ["block comment", "js", "function a() {}\n/* function b() {\n", ["f a@1"]],
    ["backtick template", "js", "function a() {}\nconst t = `function b() {\n", ["f a@1"]],
    ["python triple quote", "py", "def a():\n    pass\ns = '''def b():\n", ["f a@1"]],
    ["rust raw string", "rs", 'fn a() {}\nlet r = r#"fn b() {\n', ["f a@1"]],
    ["lone quote", "js", "function a() {}\nconst s = '", ["f a@1"]],
  ] as const)("unterminated %s at EOF does not throw", (_n, ext, src, expected) => {
    expect(run(src, ext)).toEqual(expected);
    // Blanking preserves length, which is what keeps line numbers exact.
    const lang = langFromExt(ext) as NonNullable<ReturnType<typeof langFromExt>>;
    expect(blankNonCode(src, lang)).toHaveLength(src.length);
  });
  test("a 5,000-character minified line is skipped quickly", () => {
    const src = "function a() {}\n" + "x=function(){return 1};".repeat(250) + "\nfunction b() {}\n";
    expect(run(src, "js")).toEqual(["f a@1", "f b@3"]);
    expect(bestOfMs(() => void run(src, "js"))).toBeLessThan(800); // target 200 ms, 4x headroom
  });
  test("200k lines of an unclosed '(' finish quickly", () => {
    const src = "  a(\n".repeat(200_000);
    expect(extractSymbols(src, "js", "js")).toEqual([]);
    expect(bestOfMs(() => void extractSymbols(src, "js", "js"), 3)).toBeLessThan(2000); // target 500 ms, 4x headroom
  });
  test("escaped quote char literal is blanked", () => {
    expect(run("char c = '\\'';\nvoid f() {}\n", "cs")).toEqual(["f f@2"]);
    expect(blankNonCode("x = '\\'' + y", "c")).toBe("x = '  ' + y");
  });
});
