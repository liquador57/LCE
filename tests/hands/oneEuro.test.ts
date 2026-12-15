import { describe, expect, test } from "vitest";
import { deriveRng } from "../../src/core/rng";
import { CURSOR_FILTER, oneEuro, type OneEuroState } from "../../src/hands/oneEuro";

/** Runs the filter over (t, x) samples and returns the outputs. */
function run(samples: [number, number][], p = CURSOR_FILTER): number[] {
  let s: OneEuroState = null;
  return samples.map(([t, x]) => {
    const r = oneEuro(s, x, t, p);
    s = r.s;
    return r.y;
  });
}

describe("oneEuro", () => {
  test("the first sample passes straight through", () => {
    expect(run([[0, 123]])).toEqual([123]);
  });

  test("a constant signal stays constant", () => {
    const out = run(Array.from({ length: 20 }, (_, i) => [i * 33, 50] as [number, number]));
    expect(out.every((y) => y === 50)).toBe(true);
  });

  test("jitter on a still point is smoothed to under 2 px", () => {
    const rng = deriveRng("jitter", "t");
    const out = run(
      Array.from(
        { length: 60 },
        (_, i) => [i * 33, 400 + (rng.next() * 2 - 1) * 3] as [number, number],
      ),
    );
    const tail = out.slice(10);
    expect(Math.max(...tail) - Math.min(...tail)).toBeLessThan(2);
  });

  test("a fast sweep is followed closely (lag under one frame of motion)", () => {
    // 1,000 px/s at 30 fps: 33 px per frame.
    const out = run(Array.from({ length: 30 }, (_, i) => [i * 33.3, i * 33.3] as [number, number]));
    const lag = 29 * 33.3 - (out[29] as number);
    expect(lag).toBeLessThan(33.3);
  });

  test("a repeated or earlier timestamp does not produce NaN", () => {
    const out = run([
      [0, 10],
      [0, 12],
      [-5, 14],
      [33, 16],
    ]);
    expect(out.every(Number.isFinite)).toBe(true);
  });
});
