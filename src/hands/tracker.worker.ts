// The hand tracker (spec-explorer.md section 4.2): a classic worker that runs MediaPipe's HandLandmarker.
// Everything it loads comes from our own origin (the hand pack in /hands/, see scripts/hands-pack.mjs).
// Camera frames arrive as transferred ImageBitmaps and are closed as soon as inference is done; nothing
// is stored or sent anywhere except the landmark numbers back to the page.

import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import type { TrackerReq, TrackerRes } from "./protocol";
import { toHandFrame } from "./toHandFrame";

// tsconfig has no "WebWorker" lib (it clashes with DOM), so type the global scope ourselves.
interface WorkerScope {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent) => void) | null;
}
const scope = self as unknown as WorkerScope;
const post = (res: TrackerRes): void => scope.postMessage(res);

let landmarker: HandLandmarker | null = null;
let lastT = -Infinity;

async function init(baseUrl: string, delegate: "GPU" | "CPU"): Promise<void> {
  landmarker?.close();
  landmarker = null;
  // Dev serves this worker as an ES module, which needs MediaPipe's module loader; builds use the classic one.
  const fileset = await FilesetResolver.forVisionTasks(
    new URL("hands/wasm", baseUrl).href,
    import.meta.env.DEV,
  );
  landmarker = await HandLandmarker.createFromOptions(fileset, {
    baseOptions: {
      modelAssetPath: new URL("hands/hand_landmarker.task", baseUrl).href,
      delegate,
    },
    runningMode: "VIDEO",
    numHands: 2,
  });
  lastT = -Infinity;
}

scope.onmessage = (e: MessageEvent): void => {
  const req = e.data as TrackerReq;
  switch (req.type) {
    case "init":
      init(req.baseUrl, req.delegate).then(
        () => post({ type: "ready", delegate: req.delegate }),
        (err: unknown) =>
          post({ type: "error", message: err instanceof Error ? err.message : String(err) }),
      );
      return;
    case "frame": {
      const { bitmap } = req;
      try {
        if (!landmarker) throw new Error("The tracker is not ready.");
        // VIDEO mode needs strictly increasing timestamps.
        const t = req.t > lastT ? req.t : lastT + 1;
        lastT = t;
        const t0 = performance.now();
        const result = landmarker.detectForVideo(bitmap, t);
        post({
          type: "result",
          frame: toHandFrame(t, result, bitmap.width / bitmap.height),
          inferMs: performance.now() - t0,
        });
      } catch (err) {
        post({ type: "error", message: err instanceof Error ? err.message : String(err) });
      } finally {
        bitmap.close();
      }
      return;
    }
    case "close":
      landmarker?.close();
      landmarker = null;
      return;
  }
};
