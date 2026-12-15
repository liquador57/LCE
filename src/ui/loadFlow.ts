// The load pipeline behind the home screen: read the source, then lay out its folders.
// It is separate from main.ts so its Cancel behaviour can be unit tested with a fake client.

import { WorkerError, type LoadSource, type WorkerClient } from "../worker/client";

/** The slice of WorkerClient the pipeline uses (lets tests pass a fake). */
export type LoadClient = Pick<WorkerClient, "load" | "layout">;

export type LoadRequest = {
  source: LoadSource;
  /** Collapsed-folder names override; undefined = the default list. */
  collapsedNames: readonly string[] | undefined;
};

/**
 * Loads, then lays out. `isCancelled` is checked after every step: Cancel only reaches the worker while
 * the repo is still being fetched, so once that step is over the pipeline itself has to notice the click
 * and stop (it throws a "cancelled" WorkerError, which the home screen treats as "back to idle").
 */
export async function loadExplorer(
  client: LoadClient,
  req: LoadRequest,
  isCancelled: () => boolean,
) {
  const stopIfCancelled = (): void => {
    if (isCancelled()) throw new WorkerError("cancelled", "Cancelled");
  };
  const summary = await client.load(req.source);
  stopIfCancelled();
  const layout = await client.layout(req.collapsedNames);
  stopIfCancelled();
  return { summary, layout };
}
