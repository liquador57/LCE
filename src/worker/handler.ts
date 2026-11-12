// The worker's brain: turns one request into replies. It never touches `self`, so
// tests can call `handle` directly; worker.ts only wires it to postMessage.

import type { Dungeon, FileNode, FileTree } from "../core/types";
import { DEFAULT_OPTIONS, generate } from "../generator/generate";
import { buildFolderTree, type FolderNode } from "../generator/folders";
import { generateFileChamber, generateRoomInterior } from "../generator/interior";
import { fetchRaw, GithubError, loadGithubTree, parseGithubInput } from "../scanner/github";
import type { LocalFiles } from "../scanner/local";
import { normalize } from "../scanner/normalize";
import { BINARY_EXTS, isBinary, scanText, type FileScan, type ScanResults } from "../scanner/contentScan";
import type { OutlineSymbol } from "../outline/outline";
import { comparePaths } from "../core/paths";
import { computeFeatures, roomNotes } from "../signals/signals";
import type { FeaturesData, FileChamberData, LoadSummary, PathsData, Req, Res, RoomInteriorData } from "./protocol";

/** Most file texts kept in memory at once (least recently used are dropped). */
export const TEXT_CACHE_LIMIT = 50;

export type WorkerState = {
  tree: FileTree | null;
  /** Local sources only: path -> File, for reading contents on demand. */
  localFiles: LocalFiles | null;
  /** Every non-directory node, by path. */
  nodes: Map<string, FileNode>;
  /** Folder tree of the current dungeon, by folder path (filled by `generate`). */
  folders: Map<string, FolderNode>;
  dungeon: Dungeon | null;
  scan: ScanResults;
  /** Insertion order = recency (a hit is deleted and re-inserted). */
  textCache: Map<string, string>;
  /** Abort handles for requests that can be cancelled, keyed by request id. */
  inflight: Map<number, AbortController>;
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
    scan: {},
    textCache: new Map(),
    inflight: new Map(),
  };
}

/** Placeholder: a later task replaces this with real outline extraction. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- parameters are the final signature
function symbolsFor(_text: string, _ext: string): OutlineSymbol[] {
  return [];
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
  state.scan = {};
  state.textCache.clear();
  const folderCount = tree.nodes.filter((n) => n.type === "dir").length;
  return { fileCount: state.nodes.size, folderCount, truncated: tree.truncated, source: tree.source };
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

async function readText(id: number, path: string, ctx: Ctx): Promise<{ text: string; binary: boolean }> {
  const { state } = ctx;
  const node = state.nodes.get(path);
  if (!node || !state.tree) throw new HandlerError("not_found", `No such file: ${path}`);
  if (BINARY_EXTS.has(node.ext)) return { text: "", binary: true };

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
      return dungeon;
    }

    case "roomInterior": {
      const dungeon = state.dungeon;
      const room = dungeon?.rooms.find((r) => r.id === req.roomId);
      if (!dungeon || !room) throw new HandlerError("not_found", `No such room: ${req.roomId}`);
      const files = room.folders.flatMap((p) => state.folders.get(p)?.files ?? []);
      const childRoomIds = dungeon.rooms.filter((r) => r.parent === room.id).map((r) => r.id);
      const interior = generateRoomInterior(room, files, childRoomIds, dungeon.seed);
      const data: RoomInteriorData = { interior, files };
      return data;
    }

    case "fileChamber": {
      const { text, binary } = await readText(req.id, req.path, ctx);
      const seed = state.dungeon?.seed ?? "";
      if (binary) {
        const data: FileChamberData = {
          chamber: generateFileChamber(req.path, 0, [], [], seed),
          text: "",
          scan: { lines: 0, todos: [] },
          binary: true,
        };
        return data;
      }
      const scan: FileScan = scanText(text);
      const ext = state.nodes.get(req.path)?.ext ?? "";
      const chamber = generateFileChamber(req.path, scan.lines, symbolsFor(text, ext), scan.todos, seed);
      const data: FileChamberData = { chamber, text, scan };
      return data;
    }

    case "paths": {
      if (!state.tree || !state.dungeon) throw new HandlerError("no_source", "Generate a dungeon first.");
      // A labyrinth is one sealed room: its folder is searchable, what is inside it is not.
      const sealed = state.dungeon.rooms
        .filter((r) => r.kind === "labyrinth")
        .flatMap((r) => r.folders.map((f) => f + "/"));
      const visible = (path: string): boolean => !sealed.some((prefix) => path.startsWith(prefix));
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
        features: computeFeatures(state.tree, state.scan, req.now),
        notes: roomNotes(state.tree),
      };
      return data;
    }

    case "scan":
      throw new HandlerError("not_implemented", "Scanning is not implemented yet.");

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
