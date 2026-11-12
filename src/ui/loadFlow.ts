// The load pipeline behind the home screen: read the source, build the dungeon, compute the signals.
// It is separate from main.ts so its Cancel behaviour can be unit tested with a fake client.

import { WorkerError, type LoadSource, type WorkerClient } from "../worker/client";
import type { GenOptions } from "../generator/generate";

/** The slice of WorkerClient the pipeline uses (lets tests pass a fake). */
export type LoadClient = Pick<WorkerClient, "load" | "generate" | "features">;

export type LoadRequest = {
  source: LoadSource;
  seed: string;
  options: Partial<GenOptions>;
  labyrinthNames: readonly string[] | undefined;
  /** The clock for the signals (glow / cobwebs); passed in so tests are exact. */
  now: number;
};

/**
 * Loads, generates, then asks for signals. `isCancelled` is checked after every step: Cancel only
 * reaches the worker while the repo is still being fetched, so once that step is over the pipeline
 * itself has to notice the click and stop (it throws a "cancelled" WorkerError, which the home screen
 * treats as "back to idle" rather than as an error).
 */
export async function loadDungeon(
  client: LoadClient,
  req: LoadRequest,
  isCancelled: () => boolean,
) {
  const stopIfCancelled = (): void => {
    if (isCancelled()) throw new WorkerError("cancelled", "Cancelled");
  };
  const summary = await client.load(req.source);
  stopIfCancelled();
  const dungeon = await client.generate(req.seed, req.options);
  stopIfCancelled();
  // Signals are decoration: if they fail, the map still opens without them.
  const signals = await client
    .features(req.now, req.labyrinthNames)
    .catch(() => ({ features: {}, notes: [] }));
  stopIfCancelled();
  return { summary, dungeon, signals };
}
