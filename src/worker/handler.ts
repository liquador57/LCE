// The worker's brain: turns one request into replies. It never touches `self`, so
// tests can call `handle` directly; worker.ts only wires it to postMessage.

import type { Dungeon, FileNode, FileTree } from "../core/types";
import { DEFAULT_OPTIONS, generate } from "../generator/generate";
import { buildFolderTree, type FolderNode } from "../generator/folders";
import { generateFileChamber, generateRoomInterior } from "../generator/interior";
import { fetchRaw, GithubError, loadGithubTree, parseGithubInput } from "../scanner/github";
import type { LocalFiles } from "../scanner/local";
import { normalize } from "../scanner/normalize";
import {
  BINARY_EXTS,
  isBinary,
  LOCAL_MAX_FILE_BYTES,
  scanText,
  selectScanTargets,
  type FileScan,
  type ScanResults,
} from "../scanner/contentScan";
import { extractSymbols, langFromExt } from "../outline/outline";
import { comparePaths } from "../core/paths";
import { DEFAULT_LABYRINTHS, isInLabyrinth } from "../core/labyrinths";
import { ownGet, pathRecord } from "../core/records";
import { computeFeatures, roomNotes } from "../signals/signals";
import { layoutFromFolders } from "../layout/build";
import type { GridLayout } from "../layout/types";
import { categorize, extTag } from "../model/fileType";
import {
  DEFAULT_COLLAPSED,
  buildFolderTree as buildModelFolders,
  type FolderNode as ModelFolder,
} from "../model/folders";
import type {
  FeaturesData,
  FileChamberData,
  FileDetailsData,
  FolderFilesData,
  LoadSummary,
  PathsData,
  Req,
  Res,
  RoomInteriorData,
  ScanPlanData,
  ScanSummary,
  SnapshotSourceData,
} from "./protocol";

/** Snapshot export: most bytes of file text put into one file. */
export const SNAPSHOT_TEXT_CAP_BYTES = 50 * 1024 * 1024;

/** Most file texts kept in memory at once (least recently used are dropped). */
export const TEXT_CACHE_LIMIT = 50;
/** Local scan: files read between two `scanUpdate` messages. */
export const LOCAL_SCAN_BATCH = 50;
/** GitHub scan: results are posted every this many files (and once more at the end). */
export const GITHUB_SCAN_BATCH = 25;
/** GitHub scan: downloads in flight at once. */
export const GITHUB_SCAN_CONCURRENCY = 6;

export type WorkerState = {
  tree: FileTree | null;
  /** Local sources only: path -> File, for reading contents on demand. */
  localFiles: LocalFiles | null;
  /** Every non-directory node, by path. */
  nodes: Map<string, FileNode>;
  /** Folder tree of the current dungeon, by folder path (filled by `generate`). */
  folders: Map<string, FolderNode>;
  dungeon: Dungeon | null;
  /** The explorer's layout (filled by `layout`). */
  layout: GridLayout | null;
  /** Card id -> the folders merged into that card (filled by `layout`). */
  cardFolders: Map<string, string[]>;
  /** The explorer's folder tree, by path (filled by `layout`). */
  modelFolders: Map<string, ModelFolder>;
  /** The labyrinth names the current dungeon was generated with (they decide what search may show). */
  labyrinthNames: readonly string[];
  scan: ScanResults;
  /** Insertion order = recency (a hit is deleted and re-inserted). */
  textCache: Map<string, string>;
  /** Abort handles for requests that can be cancelled, keyed by request id. */
  inflight: Map<number, AbortController>;
  /** True while a snapshot is loaded: nothing may be read from a folder or fetched from the network. */
  offline: boolean;
  /** Snapshot only: the file texts that were embedded (all of them, not an LRU). */
  embedded: Map<string, string>;
};

export type Ctx = {
  state: WorkerState;
  post(res: Res): void;
  fetchFn: typeof fetch;
};

export function createState(): WorkerState {
  return {
    tree: null,
    localFiles: null,
    nodes: new Map(),
    folders: new Map(),
    dungeon: null,
    layout: null,
    cardFolders: new Map(),
    modelFolders: new Map(),
    labyrinthNames: DEFAULT_LABYRINTHS,
    scan: pathRecord(),
    textCache: new Map(),
    inflight: new Map(),
    offline: false,
    embedded: new Map(),
  };
}

/** An error with a code the UI can switch on. */
class HandlerError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

function cacheGet(state: WorkerState, path: string): string | undefined {
  const text = state.textCache.get(path);
  if (text !== undefined) {
    state.textCache.delete(path);
    state.textCache.set(path, text); // move to most-recent
  }
  return text;
}

function cachePut(state: WorkerState, path: string, text: string): void {
  state.textCache.delete(path);
  state.textCache.set(path, text);
  while (state.textCache.size > TEXT_CACHE_LIMIT) {
    const oldest = state.textCache.keys().next().value as string;
    state.textCache.delete(oldest);
  }
}

/** Replaces the loaded source and forgets everything derived from the old one. */
function setSource(state: WorkerState, tree: FileTree, localFiles: LocalFiles | null): LoadSummary {
  state.tree = tree;
  state.localFiles = localFiles;
  state.nodes = new Map(tree.nodes.filter((n) => n.type !== "dir").map((n) => [n.path, n]));
  state.folders = new Map();
  state.dungeon = null;
  state.layout = null;
  state.cardFolders = new Map();
  state.modelFolders = new Map();
  state.labyrinthNames = DEFAULT_LABYRINTHS;
  state.scan = pathRecord();
  state.textCache.clear();
  state.offline = false;
  state.embedded = new Map();
  const folderCount = tree.nodes.filter((n) => n.type === "dir").length;
  return {
    fileCount: state.nodes.size,
    folderCount,
    truncated: tree.truncated,
    source: tree.source,
  };
}

/** Indexes a folder tree by path. Iterative: folders can nest thousands deep. */
function indexFolders(root: FolderNode): Map<string, FolderNode> {
  const map = new Map<string, FolderNode>();
  const stack = [root];
  while (stack.length > 0) {
    const f = stack.pop() as FolderNode;
    map.set(f.path, f);
    for (const c of f.children) stack.push(c);
  }
  return map;
}

/** Runs `fn` with a fetch that a `cancel` request for this id can abort. */
async function cancellable<T>(
  id: number,
  ctx: Ctx,
  fn: (fetchFn: typeof fetch) => Promise<T>,
): Promise<T> {
  const ac = new AbortController();
  ctx.state.inflight.set(id, ac);
  const wrapped: typeof fetch = (input, init) => ctx.fetchFn(input, { ...init, signal: ac.signal });
  try {
    return await fn(wrapped);
  } catch (e) {
    // The scanner turns an aborted fetch into a "network" error; report it as a cancel instead.
    if (ac.signal.aborted) throw new HandlerError("cancelled", "Cancelled");
    throw e;
  } finally {
    ctx.state.inflight.delete(id);
  }
}

async function loadGithub(id: number, input: string, ctx: Ctx): Promise<LoadSummary> {
  const parsed = parseGithubInput(input);
  if ("error" in parsed) throw new HandlerError("bad_input", parsed.error);
  ctx.post({ id, type: "progress", stage: "resolve" });
  const tree = await cancellable(id, ctx, (fetchFn) =>
    loadGithubTree(parsed, (url, init) => {
      // The tree request comes last in the sequence; its start marks the "tree" stage.
      if (String(url).includes("/git/trees/")) ctx.post({ id, type: "progress", stage: "tree" });
      return fetchFn(url, init);
    }),
  );
  return setSource(ctx.state, tree, null);
}

async function readText(
  id: number,
  path: string,
  ctx: Ctx,
): Promise<{ text: string; binary: boolean; unavailable?: boolean }> {
  const { state } = ctx;
  const node = state.nodes.get(path);
  if (!node || !state.tree) throw new HandlerError("not_found", `No such file: ${path}`);
  if (BINARY_EXTS.has(node.ext)) return { text: "", binary: true };
  if (state.offline) {
    // A snapshot has only what was embedded; there is nowhere else to read from.
    const embedded = state.embedded.get(path);
    return embedded === undefined
      ? { text: "", binary: false, unavailable: true }
      : { text: embedded, binary: false };
  }

  const cached = cacheGet(state, path);
  if (cached !== undefined) return { text: cached, binary: false };

  let text: string;
  const src = state.tree.source;
  if (src.kind === "local") {
    const file = state.localFiles?.get(path);
    if (!file) throw new HandlerError("not_found", `No such file: ${path}`);
    // Sniff the first bytes before decoding the whole file.
    const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
    if (isBinary(head)) return { text: "", binary: true };
    text = await file.text();
  } else {
    text = await cancellable(id, ctx, (fetchFn) => fetchRaw(src, path, fetchFn));
    if (text.slice(0, 8192).includes("\0")) return { text: "", binary: true };
  }
  cachePut(state, path, text);
  return { text, binary: false };
}

type ScanReq = Extract<Req, { type: "scan" | "scanPlan" }>;

/** The files a scan (or its plan) covers. Local folders: all text files up to 2 MB. GitHub: the bounded subset. */
function scanTargets(tree: FileTree, req: ScanReq): string[] {
  const opts: { maxFiles: number; maxBytes: number; maxFileBytes?: number } = {
    maxFiles: req.maxFiles,
    maxBytes: req.maxBytes,
  };
  if (tree.source.kind === "local") opts.maxFileBytes = LOCAL_MAX_FILE_BYTES;
  return selectScanTargets(tree, opts, req.labyrinthNames);
}

function scanPlan(state: WorkerState, req: ScanReq): ScanPlanData {
  if (!state.tree) throw new HandlerError("no_source", "Load a repository or folder first.");
  if (state.offline) return { count: 0, bytes: 0 }; // a snapshot has nothing to read
  const sizes = new Map(state.tree.nodes.map((n) => [n.path, n.size]));
  const targets = scanTargets(state.tree, req);
  return { count: targets.length, bytes: targets.reduce((sum, p) => sum + (sizes.get(p) ?? 0), 0) };
}

/**
 * Reads the scan targets and posts TODO results as they come. The dungeon is never touched: results
 * only land in `state.scan`, which feeds `features` and `fileChamber`.
 *
 * Local files are read in batches of 50 (one `scanUpdate` per batch). GitHub files are downloaded by a
 * small pool of workers (6 at a time) with a `scanUpdate` every 25 files. A `cancel`, or loading another
 * source, stops new work; a 429/403 from GitHub does the same but ends with a `rate_limited` error.
 * Either way the results gathered so far are posted first.
 */
async function runScan(req: Extract<Req, { type: "scan" }>, ctx: Ctx): Promise<ScanSummary> {
  const { state } = ctx;
  const tree = state.tree;
  if (!tree) throw new HandlerError("no_source", "Load a repository or folder first.");
  if (state.offline) return { scanned: 0, skipped: 0, failed: 0 }; // a snapshot keeps the results it was saved with
  const targets = scanTargets(tree, req);
  const total = targets.length;
  const ac = new AbortController();
  state.inflight.set(req.id, ac);

  const summary: ScanSummary = { scanned: 0, skipped: 0, failed: 0 };
  let batch: ScanResults = pathRecord(); // results not yet posted
  let done = 0; // targets handled so far (scanned, skipped or failed)
  let flushedAt = 0;
  let limited = false; // GitHub said "too many requests"

  // A newer load replaces the tree: this scan then belongs to a source that is gone.
  const stopped = (): boolean => ac.signal.aborted || state.tree !== tree;

  /** Merges the batch into the state, posts it, and reports progress. */
  const flush = (): void => {
    flushedAt = done;
    if (state.tree !== tree) return;
    if (Object.keys(batch).length > 0) {
      Object.assign(state.scan, batch);
      ctx.post({ id: req.id, type: "scanUpdate", results: batch });
      batch = pathRecord();
    }
    ctx.post({ id: req.id, type: "progress", stage: "scan", done, total });
  };

  const record = (path: string, text: string): void => {
    // A NUL byte early on means binary even when the extension looked like text.
    if (text.slice(0, 8192).includes("\0")) {
      summary.skipped++;
      return;
    }
    batch[path] = scanText(text);
    summary.scanned++;
  };

  const src = tree.source;
  // GitHub requests carry the abort signal, and a 429/403 answer flags the rate limit.
  const scanFetch: typeof fetch = async (input, init) => {
    const res = await ctx.fetchFn(input, { ...init, signal: ac.signal });
    if (res.status === 429 || res.status === 403) limited = true;
    return res;
  };

  const scanOne = async (path: string): Promise<void> => {
    if (stopped() || limited) return;
    try {
      if (src.kind === "local") {
        const file = state.localFiles?.get(path);
        if (!file) throw new Error("missing");
        const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
        if (isBinary(head)) summary.skipped++;
        else record(path, await file.text());
      } else {
        record(path, await fetchRaw(src, path, scanFetch));
      }
    } catch {
      // A cancel aborts in-flight downloads, and a rate limit fails the ones it catches: neither is the file's fault.
      if (!stopped() && !limited) summary.failed++;
    }
    done++;
  };

  try {
    if (src.kind === "local") {
      for (let i = 0; i < total && !stopped(); i += LOCAL_SCAN_BATCH) {
        await Promise.all(targets.slice(i, i + LOCAL_SCAN_BATCH).map(scanOne));
        flush();
      }
    } else {
      let next = 0;
      const worker = async (): Promise<void> => {
        while (!stopped() && !limited && next < total) {
          await scanOne(targets[next++] as string);
          if (done - flushedAt >= GITHUB_SCAN_BATCH) flush();
        }
      };
      await Promise.all(Array.from({ length: Math.min(GITHUB_SCAN_CONCURRENCY, total) }, worker));
      flush();
    }
  } finally {
    state.inflight.delete(req.id);
  }

  if (stopped()) throw new HandlerError("cancelled", "Cancelled");
  if (limited) {
    throw new HandlerError(
      "rate_limited",
      `GitHub content limit reached — scanned ${summary.scanned} of ${total} files.`,
    );
  }
  return summary;
}

/** Reads a local file's text unless it looks binary (NUL byte in the first 8 KB). */
async function readLocalText(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  return isBinary(head) ? null : file.text();
}

/**
 * Gathers what a snapshot needs. File contents only on request: local folders read their text files
 * (<= 2 MB, not inside labyrinths, <= maxBytes in total); GitHub repos hand over what is already cached.
 */
async function exportSnapshot(
  req: Extract<Req, { type: "exportSnapshot" }>,
  state: WorkerState,
): Promise<SnapshotSourceData> {
  const tree = state.tree;
  if (!tree) throw new HandlerError("no_source", "Load a repository or folder first.");
  const base = { tree, scan: { ...state.scan } };
  if (!req.includeText) return { ...base, texts: null, capped: false };

  const entries: [string, string][] = [];
  let capped = false;
  if (tree.source.kind === "github") {
    for (const [path, text] of state.textCache) entries.push([path, text]);
  } else {
    const limit = req.maxBytes ?? SNAPSHOT_TEXT_CAP_BYTES;
    let total = 0;
    for (const node of tree.nodes) {
      if (node.type !== "file" || BINARY_EXTS.has(node.ext) || node.size > LOCAL_MAX_FILE_BYTES)
        continue;
      if (isInLabyrinth(node.path, req.labyrinthNames)) continue; // sealed rooms are never opened, so their text is never shown
      const file = state.localFiles?.get(node.path);
      if (!file) continue;
      if (total + node.size > limit) {
        capped = true;
        break;
      }
      const text = await readLocalText(file);
      if (text === null) continue;
      total += node.size;
      entries.push([node.path, text]);
    }
  }
  // fromEntries makes plain own properties, so even a file named "__proto__" is safe.
  return { ...base, texts: Object.fromEntries(entries), capped };
}

async function dispatch(req: Req, ctx: Ctx): Promise<unknown> {
  const { state } = ctx;
  switch (req.type) {
    case "loadGithub":
      return loadGithub(req.id, req.input, ctx);

    case "loadLocal": {
      const tree = normalize(req.entries, { kind: "local", name: req.rootName });
      return setSource(state, tree, new Map(req.files));
    }

    case "generate": {
      if (!state.tree) throw new HandlerError("no_source", "Load a repository or folder first.");
      ctx.post({ id: req.id, type: "progress", stage: "build" });
      const dungeon = generate(state.tree, req.seed, req.options);
      // Interiors need the folder tree built with the same labyrinth names as the dungeon.
      const names = req.options?.labyrinthNames ?? DEFAULT_OPTIONS.labyrinthNames;
      const src = state.tree.source;
      const root = buildFolderTree(state.tree, names, src.kind === "github" ? src.repo : src.name);
      state.folders = indexFolders(root);
      state.dungeon = dungeon;
      state.labyrinthNames = names;
      return dungeon;
    }

    case "layout": {
      if (!state.tree) throw new HandlerError("no_source", "Load a repository or folder first.");
      ctx.post({ id: req.id, type: "progress", stage: "build" });
      const names = req.collapsedNames ?? DEFAULT_COLLAPSED;
      const src = state.tree.source;
      const folders = buildModelFolders(
        state.tree,
        names,
        src.kind === "github" ? src.repo : src.name,
      );
      const layout = layoutFromFolders(folders);
      const index = new Map<string, ModelFolder>();
      const stack = [folders];
      while (stack.length > 0) {
        const f = stack.pop() as ModelFolder;
        index.set(f.path, f);
        for (const c of f.children) stack.push(c);
      }
      state.layout = layout;
      state.modelFolders = index;
      state.cardFolders = new Map(layout.cards.map((c) => [c.id, c.folders]));
      state.labyrinthNames = names; // the same sealing rule for paths and file contents
      return layout;
    }

    case "folderFiles": {
      const folders = state.cardFolders.get(req.cardId);
      if (!folders) throw new HandlerError("not_found", `No such folder: ${req.cardId}`);
      const collapsed = folders.some((p) => state.modelFolders.get(p)?.collapsed === true);
      const files = collapsed
        ? []
        : folders
            .flatMap((p) => state.modelFolders.get(p)?.files ?? [])
            .map((f) => ({ ...f, category: categorize(f.path, f.ext), tag: extTag(f.path, f.ext) }))
            .sort((a, b) => comparePaths(a.path, b.path));
      const data: FolderFilesData = { files, collapsed };
      return data;
    }

    case "fileDetails": {
      // Collapsed folders are sealed: their files are never opened.
      if (isInLabyrinth(req.path, state.labyrinthNames))
        throw new HandlerError("not_found", `Sealed: ${req.path}`);
      const { text, binary, unavailable } = await readText(req.id, req.path, ctx);
      if (unavailable) {
        const scan = ownGet(state.scan, req.path) ?? { lines: 0, todos: [] };
        const data: FileDetailsData = { text: "", scan, symbols: [], unavailable: true };
        return data;
      }
      if (binary) {
        const data: FileDetailsData = {
          text: "",
          scan: { lines: 0, todos: [] },
          symbols: [],
          binary: true,
        };
        return data;
      }
      const ext = state.nodes.get(req.path)?.ext ?? "";
      const data: FileDetailsData = {
        text,
        scan: scanText(text),
        symbols: extractSymbols(text, langFromExt(ext), ext),
      };
      return data;
    }

    case "roomInterior": {
      const dungeon = state.dungeon;
      const room = dungeon?.rooms.find((r) => r.id === req.roomId);
      if (!dungeon || !room) throw new HandlerError("not_found", `No such room: ${req.roomId}`);
      const files = room.folders.flatMap((p) => state.folders.get(p)?.files ?? []);
      const childRoomIds = dungeon.rooms.filter((r) => r.parent === room.id).map((r) => r.id);
      const interior = generateRoomInterior(
        room,
        files,
        childRoomIds,
        dungeon.seed,
        dungeon.layout,
      );
      const data: RoomInteriorData = { interior, files };
      return data;
    }

    case "fileChamber": {
      // Labyrinth contents are sealed: even when small `rooms=` merged a labyrinth into an ordinary room.
      if (isInLabyrinth(req.path, state.labyrinthNames))
        throw new HandlerError("not_found", `Sealed: ${req.path}`);
      const { text, binary, unavailable } = await readText(req.id, req.path, ctx);
      const seed = state.dungeon?.seed ?? "";
      const layout = state.dungeon?.layout ?? "procedural";
      if (unavailable) {
        // Snapshot without file contents: the saved scan still gives the line count and the TODO traps.
        const scan = ownGet(state.scan, req.path) ?? { lines: 0, todos: [] };
        const data: FileChamberData = {
          chamber: generateFileChamber(req.path, scan.lines, [], scan.todos, seed, layout),
          text: "",
          scan,
          unavailable: true,
        };
        return data;
      }
      if (binary) {
        const data: FileChamberData = {
          chamber: generateFileChamber(req.path, 0, [], [], seed, layout),
          text: "",
          scan: { lines: 0, todos: [] },
          binary: true,
        };
        return data;
      }
      const scan: FileScan = scanText(text);
      const ext = state.nodes.get(req.path)?.ext ?? "";
      const chamber = generateFileChamber(
        req.path,
        scan.lines,
        extractSymbols(text, langFromExt(ext), ext),
        scan.todos,
        seed,
        layout,
      );
      const data: FileChamberData = { chamber, text, scan };
      return data;
    }

    case "paths": {
      if (!state.tree || (!state.dungeon && !state.layout))
        throw new HandlerError("no_source", "Build the layout first.");
      // A labyrinth is sealed: its folder is searchable, what is inside it is not. This goes by the folder
      // names the dungeon was generated with, not by room kind: capRooms can merge a labyrinth into another
      // room (small `rooms=`), and its contents must stay hidden then too.
      const visible = (path: string): boolean => !isInLabyrinth(path, state.labyrinthNames);
      const files = [...state.nodes.keys()].filter(visible).sort(comparePaths);
      const dirs = state.tree.nodes
        .filter((n) => n.type === "dir" && visible(n.path))
        .map((n) => n.path)
        .sort(comparePaths);
      const data: PathsData = { files, dirs };
      return data;
    }

    case "features": {
      if (!state.tree) throw new HandlerError("no_source", "Load a repository or folder first.");
      const data: FeaturesData = {
        features: computeFeatures(state.tree, state.scan, req.now, req.labyrinthNames),
        notes: roomNotes(state.tree, req.labyrinthNames),
      };
      return data;
    }

    case "scan":
      return runScan(req, ctx);

    case "scanPlan":
      return scanPlan(state, req);

    case "exportSnapshot":
      return exportSnapshot(req, state);

    case "loadSnapshot": {
      const summary = setSource(state, req.data.tree, null);
      state.scan = Object.assign(pathRecord<FileScan>(), req.data.scan);
      state.offline = true;
      state.embedded = new Map(Object.entries(req.data.texts ?? {}));
      return summary;
    }

    case "cancel":
      state.inflight.get(req.target)?.abort();
      return null;
  }
}

/** Handles one request and posts its replies. Never throws. */
export async function handle(req: Req, ctx: Ctx): Promise<void> {
  try {
    const data = await dispatch(req, ctx);
    // `cancel` has no reply of its own: the cancelled request answers with an error.
    if (req.type !== "cancel") ctx.post({ id: req.id, type: "ok", data });
  } catch (e) {
    if (e instanceof GithubError) {
      const res: Res = { id: req.id, type: "error", code: e.code, message: e.message };
      if (e.resetAt !== undefined) res.resetAt = e.resetAt;
      ctx.post(res);
    } else if (e instanceof HandlerError) {
      ctx.post({ id: req.id, type: "error", code: e.code, message: e.message });
    } else {
      const message = e instanceof Error ? e.message : String(e);
      ctx.post({ id: req.id, type: "error", code: "internal", message });
    }
  }
}
