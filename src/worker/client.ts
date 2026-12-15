// Main-thread side of the worker: wraps postMessage/onmessage in promises.
// Each call gets a fresh numeric id; the worker echoes it so replies find their promise.

// `?worker&inline`: Vite puts the worker's code inside the main bundle and starts it from a blob: URL.
// That is what lets a snapshot be ONE html file that still has a worker.
import LceWorker from "./worker?worker&inline";
import type { Dungeon } from "../core/types";
import type { GenOptions } from "../generator/generate";
import type { ScanResults } from "../scanner/contentScan";
import type { LocalFiles } from "../scanner/local";
import type { RawEntry } from "../core/types";
import type {
  FeaturesData,
  FileChamberData,
  FileDetailsData,
  FolderFilesData,
  LayoutData,
  LoadSummary,
  PathsData,
  ProgressStage,
  Req,
  Res,
  RoomInteriorData,
  ScanPlanData,
  ScanSummary,
  SnapshotSourceData,
} from "./protocol";
import type { Snapshot } from "../ui/snapshot";

/** A failed worker request. `code` is what the UI switches on (e.g. "not_found"). */
export class WorkerError extends Error {
  readonly code: string;
  readonly resetAt?: number;
  constructor(code: string, message: string, resetAt?: number) {
    super(message);
    this.name = "WorkerError";
    this.code = code;
    if (resetAt !== undefined) this.resetAt = resetAt;
  }
}

export type LoadSource =
  | { kind: "github"; input: string }
  | { kind: "local"; entries: RawEntry[]; files: LocalFiles; rootName: string };

/** The slice of Worker we use (lets tests pass a fake). */
export interface WorkerLike {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent) => void) | null;
  /** The worker crashed or failed to start (script error, blocked by CSP, ...). */
  onerror: ((e: ErrorEvent) => void) | null;
  /** A reply arrived that could not be decoded. */
  onmessageerror: ((e: MessageEvent) => void) | null;
}

/** What the user sees when the worker is gone. */
export const WORKER_FAILED_MESSAGE = "Something went wrong loading the explorer. Reload the page.";

type Pending = { resolve(data: unknown): void; reject(err: Error): void };
type ProgressCb = (stage: ProgressStage, done?: number, total?: number) => void;

// Distributes Omit over the union so each request variant keeps its own fields.
type Body = Req extends infer R ? (R extends Req ? Omit<R, "id"> : never) : never;

export class WorkerClient {
  private readonly worker: WorkerLike;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private progressCbs: ProgressCb[] = [];
  private failCbs: (() => void)[] = [];
  private scanCbs: ((results: ScanResults) => void)[] = [];
  /** Id of the latest load request, so `cancelLoad` knows what to abort. */
  private loadId: number | null = null;
  /** Set once the worker has crashed: every later request fails at once instead of waiting forever. */
  private dead = false;

  constructor(worker?: WorkerLike) {
    this.worker = worker ?? new LceWorker();
    this.worker.onmessage = (e: MessageEvent): void => this.onMessage(e.data as Res);
    this.worker.onerror = (): void => this.fail();
    this.worker.onmessageerror = (): void => this.fail();
  }

  /** The worker is unusable: reject everything that is waiting. */
  private fail(): void {
    const first = !this.dead;
    this.dead = true;
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) p.reject(new WorkerError("worker_failed", WORKER_FAILED_MESSAGE));
    if (first) for (const cb of this.failCbs) cb();
  }

  /** Runs `cb` once if the worker dies (also when nothing was waiting, e.g. its script failed to load). */
  onFailed(cb: () => void): void {
    this.failCbs.push(cb);
  }

  private onMessage(res: Res): void {
    if (res.type === "progress") {
      for (const cb of this.progressCbs) cb(res.stage, res.done, res.total);
      return;
    }
    if (res.type === "scanUpdate") {
      for (const cb of this.scanCbs) cb(res.results);
      return;
    }
    const p = this.pending.get(res.id);
    if (!p) return;
    this.pending.delete(res.id);
    if (res.type === "ok") p.resolve(res.data);
    else p.reject(new WorkerError(res.code, res.message, res.resetAt));
  }

  private call<T>(body: Body): { id: number; promise: Promise<T> } {
    const id = this.nextId++;
    if (this.dead)
      return {
        id,
        promise: Promise.reject(new WorkerError("worker_failed", WORKER_FAILED_MESSAGE)),
      };
    const promise = new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (d: unknown) => void, reject });
    });
    try {
      this.worker.postMessage({ id, ...body });
    } catch {
      // e.g. a DataCloneError: the request never left, so fail just this one.
      const p = this.pending.get(id);
      this.pending.delete(id);
      p?.reject(new WorkerError("worker_failed", WORKER_FAILED_MESSAGE));
    }
    return { id, promise };
  }

  /** Loads a GitHub repo or a local folder; replaces whatever was loaded before. */
  load(source: LoadSource): Promise<LoadSummary> {
    const { id, promise } =
      source.kind === "github"
        ? this.call<LoadSummary>({ type: "loadGithub", input: source.input })
        : this.call<LoadSummary>({
            type: "loadLocal",
            entries: source.entries,
            // Maps do not cross the thread boundary cleanly, so send pairs.
            files: [...source.files],
            rootName: source.rootName,
          });
    this.loadId = id;
    return promise;
  }

  /** Fire-and-forget: a cancel has no reply, and a dead worker has nothing left to cancel. */
  private sendCancel(target: number): void {
    try {
      this.worker.postMessage({ id: this.nextId++, type: "cancel", target });
    } catch {
      // ignore
    }
  }

  /** Aborts the latest load (a GitHub fetch in flight); its promise rejects with code "cancelled". */
  cancelLoad(): void {
    if (this.loadId !== null) this.sendCancel(this.loadId);
  }

  /** Opens a parsed snapshot instead of a folder or repo: everything afterwards is answered from the snapshot alone. */
  loadSnapshot(data: Snapshot): Promise<LoadSummary> {
    const { id, promise } = this.call<LoadSummary>({ type: "loadSnapshot", data });
    this.loadId = id;
    return promise;
  }

  /** The loaded tree and scan results (plus file texts when `includeText`) for building a snapshot file. */
  exportSnapshot(
    includeText: boolean,
    labyrinthNames?: readonly string[],
  ): Promise<SnapshotSourceData> {
    return this.call<SnapshotSourceData>(
      labyrinthNames
        ? { type: "exportSnapshot", includeText, labyrinthNames }
        : { type: "exportSnapshot", includeText },
    ).promise;
  }

  generate(seed: string, options?: Partial<GenOptions>): Promise<Dungeon> {
    return this.call<Dungeon>(
      options ? { type: "generate", seed, options } : { type: "generate", seed },
    ).promise;
  }

  /** The explorer's grid of folder cards. */
  layout(collapsedNames?: readonly string[]): Promise<LayoutData> {
    return this.call<LayoutData>(
      collapsedNames ? { type: "layout", collapsedNames } : { type: "layout" },
    ).promise;
  }

  folderFiles(cardId: string): Promise<FolderFilesData> {
    return this.call<FolderFilesData>({ type: "folderFiles", cardId }).promise;
  }

  fileDetails(path: string): Promise<FileDetailsData> {
    return this.call<FileDetailsData>({ type: "fileDetails", path }).promise;
  }

  roomInterior(roomId: string): Promise<RoomInteriorData> {
    return this.call<RoomInteriorData>({ type: "roomInterior", roomId }).promise;
  }

  fileChamber(path: string): Promise<FileChamberData> {
    return this.call<FileChamberData>({ type: "fileChamber", path }).promise;
  }

  paths(): Promise<PathsData> {
    return this.call<PathsData>({ type: "paths" }).promise;
  }

  features(now: number, labyrinthNames?: readonly string[]): Promise<FeaturesData> {
    return this.call<FeaturesData>(
      labyrinthNames ? { type: "features", now, labyrinthNames } : { type: "features", now },
    ).promise;
  }

  /** How many files (and bytes) a scan with these limits would read; used for the GitHub prompt. */
  scanPlan(
    maxFiles: number,
    maxBytes: number,
    labyrinthNames?: readonly string[],
  ): Promise<ScanPlanData> {
    return this.call<ScanPlanData>(
      labyrinthNames
        ? { type: "scanPlan", maxFiles, maxBytes, labyrinthNames }
        : { type: "scanPlan", maxFiles, maxBytes },
    ).promise;
  }

  /**
   * Starts a content scan. Results stream in through `onScanUpdate` and `onProgress("scan")`; the promise
   * settles when the scan ends (rejecting with code "cancelled" or "rate_limited" after partial results).
   */
  startScan(
    maxFiles: number,
    maxBytes: number,
    labyrinthNames?: readonly string[],
  ): { promise: Promise<ScanSummary>; cancel(): void } {
    const { id, promise } = this.call<ScanSummary>(
      labyrinthNames
        ? { type: "scan", maxFiles, maxBytes, labyrinthNames }
        : { type: "scan", maxFiles, maxBytes },
    );
    return { promise, cancel: () => this.sendCancel(id) };
  }

  onProgress(cb: ProgressCb): void {
    this.progressCbs.push(cb);
  }

  onScanUpdate(cb: (results: ScanResults) => void): void {
    this.scanCbs.push(cb);
  }
}
