import { describe, expect, test } from "vitest";
import { LM, type HandSample } from "../../src/hands/landmarks";
import { makeHand, sequence } from "./handPose";

const ASPECT = 4 / 3;
/** Distance in an isotropic space (x scaled by the aspect). */
const d = (h: HandSample, a: number, b: number): number => {
  const p = h.landmarks[a]!;
  const q = h.landmarks[b]!;
  return Math.hypot((p.x - q.x) * ASPECT, p.y - q.y);
};
const size = (h: HandSample): number => d(h, LM.WRIST, LM.MIDDLE_MCP);

describe("makeHand", () => {
  test("has 21 points and the requested size", () => {
    const h = makeHand("point", { cx: 0.5, cy: 0.5, size: 0.2 });
    expect(h.landmarks).toHaveLength(21);
    expect(size(h)).toBeCloseTo(0.2, 6);
  });

  test("a pinch brings thumb and index tips together", () => {
    const h = makeHand("pinch", { cx: 0.5, cy: 0.5, size: 0.2 });
    expect(d(h, LM.THUMB_TIP, LM.INDEX_TIP) / size(h)).toBeLessThan(0.2);
  });

  test("an open palm has every fingertip farther from the wrist than its middle joint", () => {
    const h = makeHand("openPalm", { cx: 0.5, cy: 0.6, size: 0.15 });
    for (const [tip, pip] of [
      [LM.INDEX_TIP, LM.INDEX_PIP],
      [LM.MIDDLE_TIP, LM.MIDDLE_PIP],
      [LM.RING_TIP, LM.RING_PIP],
      [LM.PINKY_TIP, LM.PINKY_PIP],
    ] as const) {
      expect(d(h, LM.WRIST, tip)).toBeGreaterThan(d(h, LM.WRIST, pip) * 1.15);
    }
  });

  test("the index tip sits above the wrist by about two hand sizes when pointing", () => {
    const h = makeHand("point", { cx: 0.5, cy: 0.5, size: 0.1 });
    expect(h.landmarks[LM.INDEX_TIP]!.y).toBeLessThan(h.landmarks[LM.WRIST]!.y - 0.15);
  });

  test("Left is the mirror image of Right", () => {
    const r = makeHand("point", { cx: 0.5, cy: 0.5, size: 0.2, handedness: "Right" });
    const l = makeHand("point", { cx: 0.5, cy: 0.5, size: 0.2, handedness: "Left" });
    expect(l.handedness).toBe("Left");
    expect(l.landmarks[LM.THUMB_TIP]!.x - 0.5).toBeCloseTo(-(r.landmarks[LM.THUMB_TIP]!.x - 0.5));
  });

  test("seeded noise is repeatable and bounded", () => {
    const a = makeHand("fist", { cx: 0.5, cy: 0.5, size: 0.2, noise: 0.004, seed: "s" });
    const b = makeHand("fist", { cx: 0.5, cy: 0.5, size: 0.2, noise: 0.004, seed: "s" });
    const clean = makeHand("fist", { cx: 0.5, cy: 0.5, size: 0.2 });
    expect(a).toEqual(b);
    a.landmarks.forEach((p, i) => {
      expect(Math.abs(p.y - clean.landmarks[i]!.y)).toBeLessThanOrEqual(0.004);
    });
  });
});

describe("sequence", () => {
  test("frames at a fixed rate, interpolating the hand between keyframes", () => {
    const k = (cx: number) => makeHand("point", { cx, cy: 0.5, size: 0.2 });
    const frames = sequence(30, [
      { t: 0, hands: [k(0.4)] },
      { t: 100, hands: [k(0.6)] },
    ]);
    expect(frames.map((f) => Math.round(f.t))).toEqual([0, 33, 67, 100]);
    const wrist = (i: number) => frames[i]!.hands[0]!.landmarks[LM.WRIST]!.x;
    expect(wrist(0)).toBeCloseTo(0.4);
    expect(wrist(3)).toBeCloseTo(0.6);
    expect(wrist(1)).toBeGreaterThan(wrist(0));
    expect(frames.every((f) => f.aspect === ASPECT)).toBe(true);
  });

  test("a keyframe with no hands gives empty frames until the next keyframe", () => {
    const h = makeHand("point", { cx: 0.5, cy: 0.5, size: 0.2 });
    const frames = sequence(100, [
      { t: 0, hands: [h] },
      { t: 100, hands: [] },
      { t: 300, hands: [h] },
    ]);
    const counts = frames.map((f) => f.hands.length);
    expect(counts).toEqual([...Array<number>(10).fill(1), ...Array<number>(20).fill(0), 1]);
  });
});
