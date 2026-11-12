// Outline support: language detection and symbol extraction (the "chests" in file chambers).

import { scanSymbols } from "./patterns";

export type Lang = "js" | "py" | "c" | "cpp" | "cs" | "java" | "go" | "rust";

/** What a symbol becomes in a file chamber. */
export type SymbolKind = "function" | "class" | "section";

/** One outline entry; `line` is 1-based. */
export type OutlineSymbol = { kind: SymbolKind; name: string; line: number };

const LANG_BY_EXT: Record<string, Lang> = {
  ts: "js",
  tsx: "js",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  py: "py",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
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

const MARKDOWN_EXTS = new Set(["md", "markdown"]);
// `# Title`, optionally with a closing `###` sequence; up to 3 leading spaces.
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const SECTION_LINES = 100;

/** Markdown headings as sections; headings inside fenced code blocks are ignored. */
function markdownHeadings(text: string): OutlineSymbol[] {
  const out: OutlineSymbol[] = [];
  let fence: string | null = null; // the opening fence while inside a code block
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] as string).replace(/\r$/, "");
    const f = FENCE.exec(line);
    if (f) {
      const mark = f[1] as string;
      if (fence === null) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const h = HEADING.exec(line);
    if (h && (h[2] as string) !== "")
      out.push({ kind: "section", name: h[2] as string, line: i + 1 });
  }
  return out;
}

/** Fallback for unknown file types: one section per 100 lines. */
function lineSections(text: string): OutlineSymbol[] {
  if (text === "") return [];
  let total = 1;
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) {
    if (i < text.length - 1) total++; // a trailing newline does not start a new line
  }
  const out: OutlineSymbol[] = [];
  for (let start = 1; start <= total; start += SECTION_LINES) {
    const end = Math.min(start + SECTION_LINES - 1, total);
    out.push({ kind: "section", name: `Lines ${start}–${end}`, line: start });
  }
  return out;
}

/**
 * Outline of one file: functions and classes for supported languages, headings for Markdown,
 * otherwise a section per 100 lines. `line` is 1-based; results are in file order.
 */
export function extractSymbols(text: string, lang: Lang | null, ext: string): OutlineSymbol[] {
  if (MARKDOWN_EXTS.has(ext)) return markdownHeadings(text);
  if (lang === null) return lineSections(text);
  return scanSymbols(text, lang);
}
