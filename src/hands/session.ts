// One hand-tracking session: the camera plus the tracker worker (spec-explorer.md sections 4.2 and 5).
// Created by the "Turn on camera" button; everything it holds is released by stop().

import { startCamera, type CameraSession } from "./camera";
import { cameraErrorMessage } from "./cameraErrors";
import type { HandFrame } from "./landmarks";
import type { Delegate } from "./protocol";
import { TrackerClient, type TrackerWorkerLike } from "./trackerClient";
import { createTrackerWorker } from "./trackerWorker";

export type HandsStatus =
  | { kind: "off" }
  | { kind: "starting" }
  | { kind: "tracking"; delegate: Delegate }
  | { kind: "error"; message: string };

export type HandsSessionOptions = {
  onStatus(s: HandsStatus): void;
  onFrame(f: HandFrame, inferMs: number): void;
  /** Where the app is served from (the pack lives in `${baseUrl}hands/`). */
  baseUrl?: string;
  /** Tests pass their own worker. */
  makeWorker?: () => Promise<TrackerWorkerLike>;
};

/** A named error so cameraErrorMessage says "Hand tracking could not start." */
class TrackerError extends Error {
  override name = "TrackerError";
}

export class HandsSession {
  private camera: CameraSession | null = null;
  private tracker: TrackerClient | null = null;
  private status: HandsStatus = { kind: "off" };
  /** Bumped by every start/stop, so a start that finishes after a stop cleans up after itself. */
  private generation = 0;

  constructor(private readonly opts: HandsSessionOptions) {}

  get current(): HandsStatus {
    return this.status;
  }

  get video(): HTMLVideoElement | null {
    return this.camera?.video ?? null;
  }

  async start(): Promise<void> {
    if (this.status.kind === "starting" || this.status.kind === "tracking") return;
    const gen = ++this.generation;
    this.set({ kind: "starting" });
    let camera: CameraSession | null = null;
    let tracker: TrackerClient;
    try {
      tracker = new TrackerClient(await (this.opts.makeWorker ?? createTrackerWorker)());
    } catch (e) {
      if (gen !== this.generation) return;
      this.set({ kind: "error", message: cameraErrorMessage(new TrackerError(String(e))) });
      return;
    }
    if (gen !== this.generation) return tracker.close();
    this.tracker = tracker;
    /** This start was overtaken by a stop (or a newer start): free only what IT made. */
    const stale = (): boolean => {
      if (gen === this.generation) return false;
      camera?.stop();
      tracker.close();
      return true;
    };
    tracker.onResult((f, ms) => {
      if (gen === this.generation) this.opts.onFrame(f, ms);
    });
    tracker.onError((message) => {
      if (gen === this.generation) console.warn("Hand tracker:", message);
    });
    try {
      // Camera first: the permission prompt should come straight after the click.
      camera = await startCamera({
        wants: () => tracker.canTake(),
        onFrame: (t, bitmap) => tracker.offer(t, bitmap),
        onStopped: () => {
          if (gen === this.generation) this.stop();
        },
      });
      if (stale()) return;
      this.camera = camera;
      let delegate: Delegate;
      try {
        delegate = await tracker.init(this.opts.baseUrl ?? new URL(".", document.baseURI).href);
      } catch (e) {
        throw new TrackerError(e instanceof Error ? e.message : String(e));
      }
      if (stale()) return;
      this.set({ kind: "tracking", delegate });
    } catch (e) {
      if (stale()) return;
      this.release();
      this.set({ kind: "error", message: cameraErrorMessage(e) });
    }
  }

  /** Turns everything off: tracks stopped, worker terminated. */
  stop(): void {
    this.generation++;
    this.release();
    this.set({ kind: "off" });
  }

  private release(): void {
    this.camera?.stop();
    this.camera = null;
    this.tracker?.close();
    this.tracker = null;
  }

  private set(s: HandsStatus): void {
    this.status = s;
    this.opts.onStatus(s);
  }
}
