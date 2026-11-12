// Worker entry point. All real logic lives in handler.ts (testable without a Worker).

import { createState, handle } from "./handler";
import { safePost } from "./safePost";
import type { Req, Res } from "./protocol";

// tsconfig has no "WebWorker" lib (it clashes with DOM), so type the global scope ourselves.
interface WorkerScope {
  postMessage(msg: unknown): void;
  onmessage: ((e: MessageEvent) => void) | null;
}
const scope = self as unknown as WorkerScope;

const state = createState();

scope.onmessage = (e: MessageEvent): void => {
  const req = e.data as Req;
  // Not awaited on purpose: a `cancel` must be able to arrive while a load is running.
  void handle(req, {
    state,
    post: (res: Res) => safePost((r) => scope.postMessage(r), res),
    fetchFn: (input, init) => fetch(input, init),
  });
};
