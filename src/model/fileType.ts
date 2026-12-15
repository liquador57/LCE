// File types (spec-explorer.md section 9.1): every file gets a category (which picks its colour) and a
// tag (its own extension, so colour is never the only cue). Pure.

import { basename } from "../core/paths";

export type FileCategory =
  | "ts"
  | "js"
  | "style"
  | "markup"
  | "data"
  | "docs"
  | "media"
  | "config"
  | "test"
  | "code"
  | "other";

/** Display and tie-break order. */
export const CATEGORY_ORDER: readonly FileCategory[] = [
  "ts",
  "js",
  "style",
  "markup",
  "data",
  "docs",
  "media",
  "config",
  "test",
  "code",
  "other",
];

export const CATEGORY_LABEL: Record<FileCategory, string> = {
  ts: "TypeScript",
  js: "JavaScript",
  style: "Styles",
  markup: "Markup",
  data: "JSON & data",
  docs: "Docs",
  media: "Images & media",
  config: "Config",
  test: "Tests",
  code: "Other code",
  other: "Other",
};

const BY_EXT = new Map<string, FileCategory>();
const add = (cat: FileCategory, exts: string): void => {
  for (const e of exts.split(" ")) BY_EXT.set(e, cat);
};
add("ts", "ts tsx mts cts");
add("js", "js jsx mjs cjs");
add("style", "css scss sass less styl");
add("markup", "html htm vue svelte xml");
add("data", "json jsonc json5 csv tsv sql graphql gql");
add("docs", "md markdown mdx txt rst adoc");
add(
  "media",
  "png jpg jpeg gif webp svg ico avif bmp tif tiff mp3 mp4 wav ogg webm mov woff woff2 ttf otf eot pdf",
);
add(
  "code",
  "py go rs java kt kts c h cpp cc cxx hpp hh cs rb php swift sh bash zsh fish ps1 bat cmd lua dart scala r m mm pl ex exs erl hs clj fs fsx vb zig nim",
);
const CONFIG_EXTS = new Set("yaml yml toml ini cfg conf env lock properties".split(" "));
const CONFIG_NAMES = new Set([
  "package.json",
  "package-lock.json",
  "composer.json",
  "dockerfile",
  "makefile",
  "procfile",
  "gemfile",
  "rakefile",
  "go.mod",
  "go.sum",
]);

/** Folders whose contents are tests, whatever their names. */
const TEST_DIRS: ReadonlySet<string> = new Set(["test", "tests", "__tests__", "spec", "specs"]);

/** File name without its last extension: "a.test.ts" -> "a.test". */
function stemOf(path: string): string {
  const name = basename(path);
  const i = name.lastIndexOf(".");
  return i <= 0 ? name : name.slice(0, i);
}

/**
 * True for names and places that mean "this is a test": `a.test.ts`, `a.spec.js`, `test_a.py`,
 * `a_test.py`, `a_test.go`, `ATest.java`, `ATests.cs`, and anything inside a `test`, `tests`,
 * `__tests__`, `spec` or `specs` folder (any letter case).
 */
export function isTestFile(path: string): boolean {
  const segments = path.split("/");
  segments.pop(); // the file name itself is not a folder
  if (segments.some((s) => TEST_DIRS.has(s.toLowerCase()))) return true;
  const stem = stemOf(path);
  if (/^.+\.(?:test|spec)$/.test(stem)) return true;
  if (stem.length > 5 && (stem.startsWith("test_") || stem.endsWith("_test"))) return true;
  // "Test"/"Tests" must be capitalised and follow something, so "contest" and "latest" are not tests.
  return /^.+Tests?$/.test(stem);
}

/** The category of a file; `ext` is FileNode.ext (lowercase, no dot). First rule that matches wins. */
export function categorize(path: string, ext: string): FileCategory {
  if (isTestFile(path)) return "test";
  const name = basename(path).toLowerCase();
  if (
    name.startsWith(".") ||
    CONFIG_NAMES.has(name) ||
    CONFIG_EXTS.has(ext) ||
    /\.config\.[^.]+$/.test(name) ||
    /^tsconfig.*\.json$/.test(name) ||
    path.startsWith(".github/")
  )
    return "config";
  return BY_EXT.get(ext) ?? "other";
}

/** The text tag shown next to a colour: the extension upper-cased (max 5 characters), or "FILE". */
export function extTag(_path: string, ext: string): string {
  if (ext === "") return "FILE";
  const up = ext.toUpperCase();
  return up.length > 5 ? `${up.slice(0, 5)}…` : up;
}
