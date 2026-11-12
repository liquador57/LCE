// Content scanning: TODO/FIXME tags, binary detection, and choosing which files to scan.
// Deterministic: no randomness or clock.
import { comparePaths } from "../core/paths";
import { DEFAULT_LABYRINTHS, isInLabyrinth } from "../core/labyrinths";
import type { FileNode, FileTree } from "../core/types";
import { langFromExt } from "../outline/outline";

export type TodoTag = "TODO" | "FIXME" | "HACK" | "XXX";
export type FileScan = { lines: number; todos: { line: number; tag: TodoTag }[] };
export type ScanResults = Record<string, FileScan>;

// \b = word boundary, so "todos" (lowercase) and "TODOS" (extra letter) do not match.
// Tags are found anywhere in a line; we do not try to parse comments.
const TAG_RE = /\b(TODO|FIXME|HACK|XXX)\b/g;

/** Counts lines and finds tags. Lines are 1-based. */
export function scanText(text: string): FileScan {
  if (text === "") return { lines: 0, todos: [] };
  // Splitting on \r?\n treats CRLF and LF alike (and strips the \r before matching).
  const parts = text.split(/\r?\n/);
  // A single trailing line break does not start a new line: "a\n" is 1 line.
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  const todos: FileScan["todos"] = [];
  parts.forEach((line, i) => {
    for (const m of line.matchAll(TAG_RE)) {
      todos.push({ line: i + 1, tag: m[1] as TodoTag });
    }
  });
  return { lines: parts.length, todos };
}

/** Heuristic used by git and others: a NUL byte in the first 8 KB means binary. */
export function isBinary(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 8192);
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true;
  return false;
}

export const BINARY_EXTS: ReadonlySet<string> = new Set([
  // images
  "png",
  "jpg",
  "jpeg",
  "gif",
  "bmp",
  "ico",
  "webp",
  "avif",
  "tiff",
  "psd",
  // fonts
  "woff",
  "woff2",
  "ttf",
  "otf",
  "eot",
  // archives
  "zip",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "7z",
  "rar",
  "tar",
  "jar",
  "war",
  // media
  "mp3",
  "mp4",
  "wav",
  "ogg",
  "flac",
  "mov",
  "avi",
  "mkv",
  "webm",
  // compiled binaries
  "exe",
  "dll",
  "so",
  "dylib",
  "o",
  "a",
  "lib",
  "bin",
  "class",
  "pyc",
  "wasm",
  // documents
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  // databases
  "sqlite",
  "db",
  // bun lockfile
  "lockb",
]);

/** A file whose extension is not a known binary one (a cheap guess before downloading). */
export function isProbablyText(node: FileNode): boolean {
  return node.type === "file" && !BINARY_EXTS.has(node.ext);
}

/** Local folders: text files up to this size are scanned (no count cap; the files are already on this machine). */
export const LOCAL_MAX_FILE_BYTES = 2 * 1024 * 1024;
/** GitHub repos: the bounded scan the user approves (every file is a download). */
export const GITHUB_SCAN_LIMITS = { maxFiles: 300, maxBytes: 20 * 1024 * 1024 } as const;

/**
 * Chooses a bounded, deterministic subset of files to scan.
 * Candidates: probable-text files outside labyrinth folders (`labyrinthNames`, default list when omitted),
 * and, when `maxFileBytes` is given, no larger than that.
 * Order: outlined-language files first, then larger first, then by path.
 * Budget rule: stop once `maxFiles` are taken, but a single file that does not fit in the
 * remaining byte budget is SKIPPED (not a stopper), so smaller files after it can still fit.
 */
export function selectScanTargets(
  tree: FileTree,
  opts: { maxFiles: number; maxBytes: number; maxFileBytes?: number },
  labyrinthNames: readonly string[] = DEFAULT_LABYRINTHS,
): string[] {
  const maxFile = opts.maxFileBytes ?? Infinity;
  const candidates = tree.nodes.filter(
    (n) => isProbablyText(n) && n.size <= maxFile && !isInLabyrinth(n.path, labyrinthNames),
  );
  candidates.sort((a, b) => {
    const la = langFromExt(a.ext) !== null ? 0 : 1;
    const lb = langFromExt(b.ext) !== null ? 0 : 1;
    return la - lb || b.size - a.size || comparePaths(a.path, b.path);
  });
  const out: string[] = [];
  let bytes = 0;
  for (const n of candidates) {
    if (out.length >= opts.maxFiles) break;
    if (bytes + n.size > opts.maxBytes) continue;
    out.push(n.path);
    bytes += n.size;
  }
  return out;
}
