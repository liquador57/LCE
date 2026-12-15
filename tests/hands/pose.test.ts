import { describe, expect, test } from "vitest";
import { LM, type HandSample } from "../../src/hands/landmarks";
import {
  classifyPose,
  extendedFingers,
  handSize,
  pinchRatio,
  PINCH_ENTER,
  PINCH_LEAVE,
} from "../../src/hands/pose";
import { makeHand, type PoseName } from "../helpers/handPose";

const ASPECT = 4 / 3;
const sizes = [0.08, 0.16, 0.3]; // far, middle, near
const sides = ["Left", "Right"] as const;

/** A pinch hand whose index tip is moved so the pinch ratio is `ratio`. */
function pinchAt(ratio: number): HandSample {
  const h = makeHand("pinch", { cx: 0.5, cy: 0.7, size: 0.2 });
  const thumb = h.landmarks[LM.THUMB_TIP]!;
  const lms = h.landmarks.map((p) => ({ ...p }));
  lms[LM.INDEX_TIP] = { x: thumb.x + (ratio * 0.2) / ASPECT, y: thumb.y, z: 0 };
  return { ...h, landmarks: lms };
}

describe("features", () => {
  test("hand size is wrist to middle MCP, independent of the image aspect", () => {
    expect(handSize(makeHand("fist", { cx: 0.5, cy: 0.5, size: 0.2 }), ASPECT)).toBeCloseTo(0.2);
  });

  test("extended fingers of each pose", () => {
    const e = (p: PoseName) =>
      extendedFingers(makeHand(p, { cx: 0.5, cy: 0.6, size: 0.2 }), ASPECT);
    expect(e("openPalm")).toEqual({
      thumb: true,
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });
    expect(e("point")).toEqual({
      thumb: false,
      index: true,
      middle: false,
      ring: false,
      pinky: false,
    });
    expect(e("fist")).toEqual({
      thumb: false,
      index: false,
      middle: false,
      ring: false,
      pinky: false,
    });
  });

  test("pinch ratio is relative to hand size", () => {
    expect(pinchRatio(pinchAt(0.3), ASPECT)).toBeCloseTo(0.3, 5);
  });
});

describe("classifyPose", () => {
  const cases: [PoseName, string][] = [
    ["point", "point"],
    ["pinch", "pinch"],
    ["openPalm", "openPalm"],
    ["fist", "other"],
    ["relaxed", "other"],
  ];
  for (const [pose, expected] of cases) {
    test(`${pose} -> ${expected} at every size, both hands, tilted up to 30 degrees`, () => {
      for (const size of sizes)
        for (const handedness of sides)
          for (const angle of [-0.5, 0, 0.5]) {
            const h = makeHand(pose, { cx: 0.5, cy: 0.7, size, handedness, angle });
            expect(classifyPose(h, false, ASPECT)).toBe(expected);
          }
    });
  }

  test("hysteresis: between the two thresholds a pinch stays a pinch but does not start one", () => {
    const mid = (PINCH_ENTER + PINCH_LEAVE) / 2;
    expect(classifyPose(pinchAt(mid), true, ASPECT)).toBe("pinch");
    expect(classifyPose(pinchAt(mid), false, ASPECT)).not.toBe("pinch");
    expect(classifyPose(pinchAt(PINCH_LEAVE + 0.05), true, ASPECT)).not.toBe("pinch");
    expect(classifyPose(pinchAt(PINCH_ENTER - 0.05), false, ASPECT)).toBe("pinch");
  });
});
