// Outline support. For now only language detection; symbol extraction is added in a later task.

export type Lang = "js" | "py" | "c" | "cpp" | "cs" | "java" | "go" | "rust";

/** What a symbol becomes in a file chamber. */
export type SymbolKind = "function" | "class" | "section";

/** One outline entry; `line` is 1-based. (Extraction itself arrives in a later task.) */
export type OutlineSymbol = { kind: SymbolKind; name: string; line: number };

const LANG_BY_EXT: Record<string, Lang> = {
  ts: "js", tsx: "js", js: "js", jsx: "js", mjs: "js", cjs: "js",
  py: "py",
  c: "c", h: "c",
  cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp",
  cs: "cs",
  java: "java",
  go: "go",
  rs: "rust",
};

/** Maps a lowercase extension (no dot) to an outline language, or null if unsupported. */
export function langFromExt(ext: string): Lang | null {
  // hasOwn avoids inherited keys such as "constructor".
  return Object.hasOwn(LANG_BY_EXT, ext) ? (LANG_BY_EXT[ext] as Lang) : null;
}
