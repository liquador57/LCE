import { expect, test } from "vitest";
import { basename, comparePaths, dirname, extOf } from "../../src/core/paths";

test("comparePaths is code-unit order, not locale", () => {
  expect(["b", "B", "a", "é", "A"].sort(comparePaths)).toEqual(["A", "B", "a", "b", "é"]);
  expect(comparePaths("README.md", "readme.md")).not.toBe(0);
  expect(comparePaths("a", "a")).toBe(0);
});

test("extOf", () => {
  expect(extOf("src/A.TS")).toBe("ts");
  expect(extOf(".gitignore")).toBe("");
  expect(extOf("Makefile")).toBe("");
  expect(extOf("a/b.tar.gz")).toBe("gz");
  expect(extOf("dir.d/Makefile")).toBe("");
});

test("dirname and basename", () => {
  expect(dirname("src/app/main.ts")).toBe("src/app");
  expect(basename("src/app/main.ts")).toBe("main.ts");
  expect(dirname("main.ts")).toBe("");
  expect(basename("main.ts")).toBe("main.ts");
});
