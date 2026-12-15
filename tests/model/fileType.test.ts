import { describe, expect, test } from "vitest";
import { extOf } from "../../src/core/paths";
import {
  CATEGORY_LABEL,
  CATEGORY_ORDER,
  categorize,
  extTag,
  isTestFile,
  type FileCategory,
} from "../../src/model/fileType";

const cases: [string, FileCategory][] = [
  ["src/a.ts", "ts"],
  ["src/App.tsx", "ts"],
  ["src/types.d.ts", "ts"],
  ["lib/x.mjs", "js"],
  ["index.js", "js"],
  ["src/a.test.ts", "test"],
  ["src/a.spec.js", "test"],
  ["tests/x.json", "test"],
  ["pkg/test_util.py", "test"],
  ["e2e_test.go", "test"],
  ["package.json", "config"],
  ["package-lock.json", "config"],
  ["tsconfig.json", "config"],
  ["tsconfig.build.json", "config"],
  ["vite.config.ts", "config"],
  ["eslint.config.js", "config"],
  [".gitignore", "config"],
  [".env.local", "config"],
  [".github/workflows/ci.yml", "config"],
  ["Cargo.toml", "config"],
  ["Dockerfile", "config"],
  ["Makefile", "config"],
  ["yarn.lock", "config"],
  ["styles/site.css", "style"],
  ["styles/site.scss", "style"],
  ["index.html", "markup"],
  ["App.vue", "markup"],
  ["data.json", "data"],
  ["rows.csv", "data"],
  ["schema.graphql", "data"],
  ["README.md", "docs"],
  ["notes.txt", "docs"],
  ["logo.png", "media"],
  ["icon.svg", "media"],
  ["font.woff2", "media"],
  ["main.go", "code"],
  ["lib.rs", "code"],
  ["run.sh", "code"],
  ["Main.java", "code"],
  ["LICENSE", "other"],
  ["archive.zip", "other"],
];

describe("categorize", () => {
  for (const [path, cat] of cases) {
    test(`${path} -> ${cat}`, () => {
      expect(categorize(path, extOf(path))).toBe(cat);
    });
  }
});

describe("extTag", () => {
  test("the extension, upper-cased", () => {
    expect(extTag("a.ts", "ts")).toBe("TS");
    expect(extTag("a.tsx", "tsx")).toBe("TSX");
  });
  test("no extension", () => {
    expect(extTag("LICENSE", "")).toBe("FILE");
    expect(extTag(".gitignore", "")).toBe("FILE");
  });
  test("long extensions are cut at 5 characters", () => {
    expect(extTag("a.markdown", "markdown")).toBe("MARKD…");
  });
});

describe("categories", () => {
  test("every category has a label and a place in the order", () => {
    expect(new Set(CATEGORY_ORDER).size).toBe(11);
    for (const c of CATEGORY_ORDER) expect(CATEGORY_LABEL[c]).toBeTruthy();
  });
});

describe("isTestFile", () => {
  test("names and folders that mean tests", () => {
    for (const p of [
      "a.test.ts",
      "a.spec.js",
      "test_a.py",
      "a_test.go",
      "src/ATest.java",
      "x/ATests.cs",
      "__tests__/a.js",
      "Spec/x.rb",
    ])
      expect(isTestFile(p), p).toBe(true);
    for (const p of ["contest.ts", "latest.js", "src/testing.ts", "attest/x"])
      expect(isTestFile(p), p).toBe(false);
  });
});
