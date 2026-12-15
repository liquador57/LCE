// Main-thread side of the hand tracker (spec-explorer.md section 4.2). It starts the worker's runtime
// (GPU first, then CPU) and feeds it camera frames with backpressure: at most ONE frame is in flight, and
// a frame offered while the worker is busy is dropped (and closed) instead of queued, so latency stays bounded.

import type { HandFrame } from "./landmarks";
import type { Delegate, TrackerReq, TrackerRes } from "./protocol";

/** The slice of Worker we use (tests pass a fake). */
export interface TrackerWorkerLike {
  postMessage(msg: unknown, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  terminate(): void;
}

/** Anything with close(): an ImageBitmap in the app, a stub in tests. */
type Closable = { close(): void };

type Phase =
  | { kind: "idle" }
  | { kind: "starting"; delegate: Delegate; resolve(d: Delegate): void; reject(e: Error): void }
  | { kind: "ready" }
  | { kind: "closed" };

export class TrackerClient {
  private phase: Phase = { kind: "idle" };
  private baseUrl = "";
  private busy = false;
  private resultCbs: ((f: HandFrame, inferMs: number) => void)[] = [];
  private errorCbs: ((message: string) => void)[] = [];

  constructor(private readonly worker: TrackerWorkerLike) {
    worker.onmessage = (e) => this.onMessage(e.data as TrackerRes);
    worker.onerror = (e) => this.onMessage({ type: "error", message: e.message || "worker error" });
  }

  /** Loads the runtime and model. Tries the GPU delegate, then the CPU one. */
  init(baseUrl: string): Promise<Delegate> {
    this.baseUrl = baseUrl;
    return new Promise<Delegate>((resolve, reject) => {
      this.phase = { kind: "starting", delegate: "GPU", resolve, reject };
      this.send({ type: "init", baseUrl, delegate: "GPU" });
    });
  }

  /** True when a frame offered now would be sent (ready and idle). */
  canTake(): boolean {
    return this.phase.kind === "ready" && !this.busy;
  }

  /** Sends a frame unless one is in flight (or the tracker is not ready); returns false and closes it if dropped. */
  offer(t: number, bitmap: Closable): boolean {
    if (this.phase.kind !== "ready" || this.busy) {
      bitmap.close();
      return false;
    }
    this.busy = true;
    this.send({ type: "frame", t, bitmap: bitmap as ImageBitmap }, [bitmap as ImageBitmap]);
    return true;
  }

  onResult(cb: (f: HandFrame, inferMs: number) => void): void {
    this.resultCbs.push(cb);
  }

  /** Errors after a successful init (a failed frame, a crashed worker). */
  onError(cb: (message: string) => void): void {
    this.errorCbs.push(cb);
  }

  close(): void {
    if (this.phase.kind === "starting") this.phase.reject(new Error("closed"));
    this.phase = { kind: "closed" };
    this.worker.terminate();
  }

  private send(msg: TrackerReq, transfer: Transferable[] = []): void {
    this.worker.postMessage(msg, transfer);
  }

  private onMessage(res: TrackerRes): void {
    const phase = this.phase;
    if (phase.kind === "starting") {
      if (res.type === "ready") {
        this.phase = { kind: "ready" };
        phase.resolve(res.delegate);
      } else if (res.type === "error") {
        if (phase.delegate === "GPU") {
          this.phase = { ...phase, delegate: "CPU" };
          this.send({ type: "init", baseUrl: this.baseUrl, delegate: "CPU" });
        } else {
          this.phase = { kind: "idle" };
          phase.reject(new Error(res.message));
        }
      }
      return;
    }
    if (phase.kind !== "ready") return;
    if (res.type === "result") {
      this.busy = false;
      for (const cb of this.resultCbs) cb(res.frame, res.inferMs);
    } else if (res.type === "error") {
      this.busy = false;
      for (const cb of this.errorCbs) cb(res.message);
    }
  }
}
