// Snapshot export (spec section 8): one self-contained .html file holding the app AND a repo's file tree,
// for local folders (which cannot be shared by link). The file opens from disk with no network at all.
//
// This module is the pure part -- building and checking the embedded JSON, and gluing the page together --
// plus the DOM helpers that fetch the app's own files and start the download. The decisions (when to
// export, what to include) live in main.ts and the worker.

import { GENERATOR_VERSION } from "../generator/generate";
import type { FileNode, FileTree, Layout, SourceRef } from "../core/types";
import type { FileScan, ScanResults, TodoTag } from "../scanner/contentScan";

export const SNAPSHOT_FORMAT = "lce-snapshot";
export const SNAPSHOT_VERSION = 1;
/** The id of the <script type="application/json"> element main.ts looks for on startup. */
export const SNAPSHOT_ELEMENT_ID = "lce-snapshot";

/**
 * The page policy of a snapshot file: it replaces the app's own policy and allows no network at all.
 * (The worker runs from a blob: URL, so blob: is allowed for scripts and workers.)
 */
export const SNAPSHOT_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; worker-src blob:; connect-src 'none'";

/** The generator overrides a snapshot carries (a subset of GenOptions; absent = default). */
export type SnapshotOptions = {
  maxRooms?: number;
  labyrinthNames?: readonly string[];
  /** Absent = procedural (the default); a direct layout reopens as it was saved. */
  layout?: Layout;
};

/** A snapshot, parsed and checked. */
export type Snapshot = {
  generatorVersion: number;
  /** Name of the root folder / repo (what the entrance is called). */
  rootName: string;
  tree: FileTree;
  seed: string;
  options: SnapshotOptions;
  fog: boolean;
  scan: ScanResults;
  /** File contents, only when the exporter opted in. */
  texts: Record<string, string> | null;
};

export type SnapshotInput = {
  tree: FileTree;
  seed: string;
  options: SnapshotOptions;
  scan: ScanResults;
  fog: boolean;
  /** null = the user did not opt in to including file contents. */
  texts: Record<string, string> | null;
};

/**
 * Makes JSON safe to put inside a <script> element: `<` becomes the escape < (so neither
 * `</script>` nor `<!--` can appear), and the two line-separator characters are escaped as well.
 * JSON.parse turns the escapes back into the original characters.
 */
export function escapeForScript(json: string): string {
  return json
    .replace(/</g, "\\u003c")
    .replace(/[\u2028\u2029]/g, (c) => (c === "\u2028" ? "\\u2028" : "\\u2029"));
}

/** The JSON to embed in a snapshot page. */
export function buildSnapshotData(input: SnapshotInput): string {
  const { tree } = input;
  const src = tree.source;
  const source =
    src.kind === "github"
      ? { kind: "github", owner: src.owner, repo: src.repo, sha: src.sha }
      : { kind: "local" };
  const options: SnapshotOptions = {};
  if (input.options.maxRooms !== undefined) options.maxRooms = input.options.maxRooms;
  if (input.options.labyrinthNames !== undefined)
    options.labyrinthNames = input.options.labyrinthNames;
  if (input.options.layout !== undefined && input.options.layout !== "procedural")
    options.layout = input.options.layout;
  const data: Record<string, unknown> = {
    format: SNAPSHOT_FORMAT,
    version: SNAPSHOT_VERSION,
    generatorVersion: GENERATOR_VERSION,
    rootName: src.kind === "github" ? src.repo : src.name,
    source,
    nodes: tree.nodes,
    truncated: tree.truncated,
    seed: input.seed,
    options,
    fog: input.fog,
    scan: input.scan,
  };
  if (input.texts !== null) data["texts"] = input.texts;
  return escapeForScript(JSON.stringify(data));
}

// ---- reading it back ---------------------------------------------------------------------------

const bad = (what: string): { error: string } => ({
  error: `This snapshot file is damaged (${what}).`,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const TAGS: readonly string[] = ["TODO", "FIXME", "HACK", "XXX"];
const NODE_TYPES: readonly string[] = ["file", "dir", "link"];

function readNodes(raw: unknown): FileNode[] | null {
  if (!Array.isArray(raw)) return null;
  const nodes: FileNode[] = [];
  for (const n of raw as unknown[]) {
    if (!isObject(n)) return null;
    const { path, type, size, ext, modified } = n;
    if (typeof path !== "string" || typeof type !== "string" || !NODE_TYPES.includes(type))
      return null;
    if (!isCount(size) || typeof ext !== "string") return null;
    const node: FileNode = { path, type: type as FileNode["type"], size, ext };
    if (modified !== undefined) {
      if (typeof modified !== "number" || !Number.isFinite(modified)) return null;
      node.modified = modified;
    }
    nodes.push(node);
  }
  return nodes;
}

function readSource(raw: unknown, rootName: string): SourceRef | null {
  if (!isObject(raw)) return null;
  if (raw["kind"] === "local") return { kind: "local", name: rootName };
  if (raw["kind"] === "github") {
    const { owner, repo, sha } = raw;
    if (
      typeof owner === "string" &&
      typeof repo === "string" &&
      typeof sha === "string" &&
      /^[0-9a-f]{40}$/.test(sha)
    ) {
      return { kind: "github", owner, repo, sha };
    }
  }
  return null;
}

function readScan(raw: unknown): ScanResults | null {
  if (!isObject(raw)) return null;
  const entries: [string, FileScan][] = [];
  for (const [path, v] of Object.entries(raw)) {
    if (!isObject(v) || !isCount(v["lines"]) || !Array.isArray(v["todos"])) return null;
    const todos: FileScan["todos"] = [];
    for (const t of v["todos"] as unknown[]) {
      if (
        !isObject(t) ||
        !isCount(t["line"]) ||
        typeof t["tag"] !== "string" ||
        !TAGS.includes(t["tag"])
      )
        return null;
      todos.push({ line: t["line"], tag: t["tag"] as TodoTag });
    }
    entries.push([path, { lines: v["lines"], todos }]);
  }
  // fromEntries defines plain own properties, so a file literally named "__proto__" is harmless.
  return Object.fromEntries(entries);
}

function readTexts(raw: unknown): Record<string, string> | null {
  if (!isObject(raw)) return null;
  const entries = Object.entries(raw);
  if (!entries.every(([, v]) => typeof v === "string")) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

function readOptions(raw: unknown): SnapshotOptions | null {
  if (!isObject(raw)) return null;
  const options: SnapshotOptions = {};
  const { maxRooms, labyrinthNames, layout } = raw;
  if (layout !== undefined) {
    if (layout !== "down" && layout !== "right") return null;
    options.layout = layout;
  }
  if (maxRooms !== undefined) {
    if (typeof maxRooms !== "number" || !Number.isInteger(maxRooms) || maxRooms < 1) return null;
    options.maxRooms = maxRooms;
  }
  if (labyrinthNames !== undefined) {
    if (
      !Array.isArray(labyrinthNames) ||
      !(labyrinthNames as unknown[]).every((s) => typeof s === "string")
    )
      return null;
    options.labyrinthNames = labyrinthNames as string[];
  }
  return options;
}

/** Reads and checks snapshot JSON. Anything wrong -- bad JSON, wrong format or version, wrong shapes -- gives `{ error }`. */
export function parseSnapshotData(json: string): Snapshot | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return bad("not valid JSON");
  }
  if (!isObject(raw) || raw["format"] !== SNAPSHOT_FORMAT)
    return { error: "This is not an LCE snapshot." };
  if (raw["version"] !== SNAPSHOT_VERSION)
    return { error: "This snapshot was made by a newer version of LCE and cannot be opened." };

  const { generatorVersion, rootName, seed, fog, truncated } = raw;
  if (typeof generatorVersion !== "number" || typeof rootName !== "string") return bad("header");
  if (
    typeof seed !== "string" ||
    seed === "" ||
    typeof fog !== "boolean" ||
    typeof truncated !== "boolean"
  )
    return bad("settings");
  const source = readSource(raw["source"], rootName);
  if (!source) return bad("source");
  const nodes = readNodes(raw["nodes"]);
  if (!nodes) return bad("file list");
  const options = readOptions(raw["options"]);
  if (!options) return bad("options");
  const scan = readScan(raw["scan"]);
  if (!scan) return bad("scan results");
  let texts: Record<string, string> | null = null;
  if (raw["texts"] !== undefined) {
    texts = readTexts(raw["texts"]);
    if (!texts) return bad("file contents");
  }
  return {
    generatorVersion,
    rootName,
    tree: { source, nodes, truncated },
    seed,
    options,
    fog,
    scan,
    texts,
  };
}

// ---- the file --------------------------------------------------------------------------------

/** `lce-<root>-<seed>.html`, with anything that is not safe in a file name (and whitespace) replaced by `-`. */
export function snapshotFilename(rootName: string, seed: string): string {
  const clean = (s: string): string => s.replace(/[\\/:*?"<>|\s\p{Cc}]/gu, "-").slice(0, 60);
  return `lce-${clean(rootName)}-${clean(seed)}.html`;
}

/** Makes script text safe to sit inside an inline <script>: no `</script` and no `<!--` can appear. */
function escapeInlineJs(js: string): string {
  return js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

const SCRIPT_TAG = /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>\s*/gi;
const STYLE_LINK =
  /<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"[^>]*>\s*|<link\b[^>]*\bhref="([^"]+)"[^>]*\brel="stylesheet"[^>]*>\s*/gi;
const PRELOAD_LINK = /<link\b[^>]*\brel="modulepreload"[^>]*>\s*/gi;
const CSP_META = /<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*>\s*/gi;

/**
 * Turns the app's own index.html into the snapshot page: every script / stylesheet it links is fetched
 * with `readAsset` and written inline, the app's CSP is replaced by SNAPSHOT_CSP, and the data is appended.
 * (All replacements use functions, so `$` in code or data is never read as a replacement pattern.)
 */
export async function buildSnapshotHtml(
  indexHtml: string,
  readAsset: (href: string) => Promise<string>,
  dataJson: string,
): Promise<string> {
  // Fetch first (replace callbacks cannot await): collect every distinct href.
  const hrefs = new Set<string>();
  for (const m of indexHtml.matchAll(SCRIPT_TAG)) hrefs.add(m[1] as string);
  for (const m of indexHtml.matchAll(STYLE_LINK)) hrefs.add((m[1] ?? m[2]) as string);
  const assets = new Map<string, string>();
  for (const href of hrefs) assets.set(href, await readAsset(href));

  // Order matters: the head and body markers are found in the small original page FIRST. Once the app's
  // script is inline, "</body>" or "<head>" may also appear inside the code (as plain strings).
  const csp = `<meta http-equiv="Content-Security-Policy" content="${SNAPSHOT_CSP}">\n`;
  const dataTag = `<script type="application/json" id="${SNAPSHOT_ELEMENT_ID}">${dataJson}</script>\n`;
  return indexHtml
    .replace(CSP_META, "")
    .replace(PRELOAD_LINK, "")
    .replace(/<head[^>]*>/i, (head) => head + "\n" + csp) // the policy goes first in <head>
    .replace(/<\/body>/i, () => dataTag + "</body>")
    .replace(
      STYLE_LINK,
      (_m, a: string | undefined, b: string | undefined) =>
        `<style>${assets.get((a ?? b) as string) ?? ""}</style>\n`,
    )
    .replace(
      SCRIPT_TAG,
      (_m, href: string) =>
        `<script type="module">${escapeInlineJs(assets.get(href) ?? "")}</script>\n`,
    );
}

/**
 * Builds the snapshot page from the running app's own files. Production builds only: the app's
 * index.html, script and stylesheet are fetched from where the page itself is served.
 */
export async function buildSnapshotFromRunningApp(dataJson: string): Promise<string> {
  const base = new URL(".", document.baseURI).href;
  const get = async (url: string): Promise<string> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not read ${url} (${res.status})`);
    return res.text();
  };
  const indexHtml = await get(new URL("index.html", base).href);
  return buildSnapshotHtml(indexHtml, (href) => get(new URL(href, base).href), dataJson);
}

/** Starts a browser download of `html` as `filename`. */
export function downloadHtml(filename: string, html: string): void {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
