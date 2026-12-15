import { describe, expect, test } from "vitest";
import { toHandFrame } from "../../src/hands/toHandFrame";

const pts = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i / 100, y: 0.5, z: 0 }));

describe("toHandFrame", () => {
  test("maps landmarks and handedness, in order", () => {
    const f = toHandFrame(42, {
      landmarks: [pts(21), pts(21)],
      handedness: [[{ categoryName: "Right", score: 0.9 }], [{ categoryName: "Left", score: 0.8 }]],
    });
    expect(f.t).toBe(42);
    expect(f.hands.map((h) => [h.handedness, h.score])).toEqual([
      ["Right", 0.9],
      ["Left", 0.8],
    ]);
    expect(f.hands[0]?.landmarks).toHaveLength(21);
    expect(f.hands[0]?.landmarks[3]).toEqual({ x: 0.03, y: 0.5, z: 0 });
  });

  test("carries the image aspect when given", () => {
    const r = { landmarks: [], handedness: [] };
    expect(toHandFrame(1, r, 4 / 3)).toEqual({ t: 1, hands: [], aspect: 4 / 3 });
    expect(toHandFrame(1, r)).toEqual({ t: 1, hands: [] });
  });

  test("drops a hand without exactly 21 points", () => {
    const f = toHandFrame(1, {
      landmarks: [pts(20), pts(21)],
      handedness: [[{ categoryName: "Right", score: 1 }], [{ categoryName: "Left", score: 1 }]],
    });
    expect(f.hands.map((h) => h.handedness)).toEqual(["Left"]);
  });

  test("drops a hand with an unknown handedness label or none at all", () => {
    const f = toHandFrame(1, {
      landmarks: [pts(21), pts(21)],
      handedness: [[{ categoryName: "Up", score: 1 }], []],
    });
    expect(f.hands).toEqual([]);
  });

  test("copies plain numbers, so the result survives postMessage", () => {
    const lm = Object.assign(Object.create({ extra: 1 }), {
      x: 0.1,
      y: 0.2,
      z: 0.3,
      visibility: 1,
    });
    const f = toHandFrame(1, {
      landmarks: [[lm, ...pts(20)]],
      handedness: [[{ categoryName: "Left", score: 1 }]],
    });
    expect(Object.keys(f.hands[0]?.landmarks[0] ?? {})).toEqual(["x", "y", "z"]);
  });
});
