/**
 * Wall-clock timing helper for performance assertions.
 *
 * A single timed call is noisy: the first call pays JIT/compile cost and a busy CI
 * machine can stall any run. So we warm up once, then report the BEST of several
 * runs, which approximates "how fast can this go" and ignores random hiccups.
 */
export function bestOfMs(fn: () => void, runs = 5): number {
  fn(); // warm-up (not measured)
  let best = Infinity;
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  return best;
}
