import { expect, test } from "vitest";
import { langFromExt } from "../../src/outline/outline";

test.each([
  ["ts", "js"],
  ["tsx", "js"],
  ["js", "js"],
  ["jsx", "js"],
  ["mjs", "js"],
  ["cjs", "js"],
  ["py", "py"],
  ["c", "c"],
  ["h", "c"],
  ["cpp", "cpp"],
  ["cc", "cpp"],
  ["cxx", "cpp"],
  ["hpp", "cpp"],
  ["hh", "cpp"],
  ["hxx", "cpp"],
  ["cs", "cs"],
  ["java", "java"],
  ["go", "go"],
  ["rs", "rust"],
  ["md", null],
  ["", null],
  ["constructor", null],
])("langFromExt(%j) -> %j", (ext, lang) => {
  expect(langFromExt(ext)).toBe(lang);
});
