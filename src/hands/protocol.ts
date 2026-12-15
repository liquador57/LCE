// Messages between the main thread (trackerClient.ts) and the tracker worker (tracker.worker.ts).
// Frames go one at a time: the client never sends a frame while another is being processed.

import type { HandFrame } from "./landmarks";

export type Delegate = "GPU" | "CPU";

export type TrackerReq =
  /** Loads the runtime from `${baseUrl}hands/wasm/` and the model from `${baseUrl}hands/`. */
  | { type: "init"; baseUrl: string; delegate: Delegate }
  /** One camera frame. The bitmap is transferred; the worker closes it. */
  | { type: "frame"; t: number; bitmap: ImageBitmap }
  | { type: "close" };

export type TrackerRes =
  | { type: "ready"; delegate: Delegate }
  | { type: "result"; frame: HandFrame; inferMs: number }
  | { type: "error"; message: string };
