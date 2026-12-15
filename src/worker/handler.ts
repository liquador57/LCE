// The worker's brain: turns one request into replies. It never touches `self`, so
// tests can call `handle` directly; worker.ts only wires it to postMessage.

import { DEFAULT_COLLAPSED, isInCollapsed } from "../core/collapsed";
import { comparePaths } from "../core/paths";
import { ownGet, pathRecord } from "../core/records";
import type { FileNode, FileTree } from "../core/types";
import { layoutFromFolders } from "../layout/build";
import type { GridLayout } from "../layout/types";
import { categorize, extTag } from "../model/fileType";
import { buildFolderTree, type FolderNode } from "../model/folders";
import { extractSymbols, langFromExt } from "../outline/outline";
import {
  BINARY_EXTS,
  isBinary,
  LOCAL_MAX_FILE_BYTES,
  scanText,
  type FileScan,
  type ScanResults,
} from "../scanner/contentScan";
import { fetchRaw, GithubError, loadGithubTree, parseGithubInput } from "../scanner/github";
import type { LocalFiles } from "../scanner/local";
import { normalize } from "../scanner/normalize";
import type {
  FileDetailsData,
  FolderFilesData,
  LoadSummary,
  PathsData,
  Req,
  Res,
  SnapshotSourceData,
} from "./protocol";

/** Snapshot export: most bytes of file text put into one file. */
export const SNAPSHOT_TEXT_CAP_BYTES = 50 * 1024 * 1024;

/** Most file texts kept in memory at once (least recently used are dropped). */
export const TEXT_CACHE_LIMIT = 50;

export type WorkerState = {
  tree: FileTree | null;
  /** Local sources only: path -> File, for reading contents on demand. */
  localFiles: LocalFiles | null;
  /** Every non-directory node, by path. */
  nodes: Map<string, FileNode>;
  /** The explorer's layout (filled by `layout`). */
  layout: GridLayout | null;
  /** Card id -> the folders merged into that card (filled by `layout`). */
  cardFolders: Map<string, string[]>;
  /** The folder tree of the layout, by path (filled by `layout`). */
  folders: Map<string, FolderNode>;
  /** The collapsed-folder names of the layout: their contents are never listed, searched or opened. */
  collapsedNames: readonly string[];
  /** Line and TODO results of every file opened so far (snapshots carry them). */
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
    layout: null,
    cardFolders: new Map(),
    folders: new Map(),
    collapsedNames: DEFAULT_COLLAPSED,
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
  state.layout = null;
  state.cardFolders = new Map();
  state.folders = new Map();
  state.collapsedNames = DEFAULT_COLLAPSED;
  state.scan = pathRecord();
  state.textCache.clear();
  state.offline = false;
  state.embedded = new Map();
  return {
    fileCount: state.nodes.size,
    folderCount: tree.nodes.filter((n) => n.type === "dir").length,
    truncated: tree.truncated,
    source: tree.source,
  };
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

/** Reads a local file's text unless it looks binary (NUL byte in the first 8 KB). */
async function readLocalText(file: File): Promise<string | null> {
  const head = new Uint8Array(await file.slice(0, 8192).arrayBuffer());
  return isBinary(head) ? null : file.text();
}

/**
 * Gathers what a snapshot needs. File contents only on request: local folders read their text files
 * (<= 2 MB, not inside collapsed folders, <= maxBytes in total); GitHub repos hand over what is cached.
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
      // Collapsed folders are never opened, so their text is never shown: leave it out.
      if (isInCollapsed(node.path, req.collapsedNames)) continue;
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

    case "layout": {
      if (!state.tree) throw new HandlerError("no_source", "Load a repository or folder first.");
      ctx.post({ id: req.id, type: "progress", stage: "build" });
      const names = req.collapsedNames ?? DEFAULT_COLLAPSED;
      const src = state.tree.source;
      const folders = buildFolderTree(
        state.tree,
        names,
        src.kind === "github" ? src.repo : src.name,
      );
      const layout = layoutFromFolders(folders);
      const index = new Map<string, FolderNode>();
      const stack = [folders];
      while (stack.length > 0) {
        const f = stack.pop() as FolderNode;
        index.set(f.path, f);
        for (const c of f.children) stack.push(c);
      }
      state.layout = layout;
      state.folders = index;
      state.cardFolders = new Map(layout.cards.map((c) => [c.id, c.folders]));
      state.collapsedNames = names; // the same sealing rule for paths and file contents
      return layout;
    }

    case "folderFiles": {
      const folders = state.cardFolders.get(req.cardId);
      if (!folders) throw new HandlerError("not_found", `No such folder: ${req.cardId}`);
      const collapsed = folders.some((p) => state.folders.get(p)?.collapsed === true);
      const files = collapsed
        ? []
        : folders
            .flatMap((p) => state.folders.get(p)?.files ?? [])
            .map((f) => ({ ...f, category: categorize(f.path, f.ext), tag: extTag(f.path, f.ext) }))
            .sort((a, b) => comparePaths(a.path, b.path));
      const data: FolderFilesData = { files, collapsed };
      return data;
    }

    case "fileDetails": {
      // Collapsed folders are sealed: their files are never opened.
      if (isInCollapsed(req.path, state.collapsedNames))
        throw new HandlerError("not_found", `Sealed: ${req.path}`);
      const { text, binary, unavailable } = await readText(req.id, req.path, ctx);
      if (unavailable) {
        // Snapshot without file contents: the saved results still give the line and TODO counts.
        const scan: FileScan = ownGet(state.scan, req.path) ?? { lines: 0, todos: [] };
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
      const scan = scanText(text);
      if (!state.offline) state.scan[req.path] = scan; // a snapshot exported later carries it
      const data: FileDetailsData = {
        text,
        scan,
        symbols: extractSymbols(text, langFromExt(ext), ext),
      };
      return data;
    }

    case "paths": {
      if (!state.tree || !state.layout)
        throw new HandlerError("no_source", "Build the layout first.");
      // A collapsed folder is listed; what is inside it is not.
      const visible = (path: string): boolean => !isInCollapsed(path, state.collapsedNames);
      const files = [...state.nodes.keys()].filter(visible).sort(comparePaths);
      const dirs = state.tree.nodes
        .filter((n) => n.type === "dir" && visible(n.path))
        .map((n) => n.path)
        .sort(comparePaths);
      const data: PathsData = { files, dirs };
      return data;
    }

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
