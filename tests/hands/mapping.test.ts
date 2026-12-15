import { describe, expect, test } from "vitest";
import { DEFAULT_BOX, pickHands, toScreen } from "../../src/hands/mapping";
import { makeHand } from "../helpers/handPose";

const view = { w: 1000, h: 600 };

describe("toScreen", () => {
  test("box corners map to viewport corners, mirrored left-right", () => {
    expect(toScreen({ x: 0.2, y: 0.15 }, DEFAULT_BOX, view)).toEqual({ x: 1000, y: 0 });
    expect(toScreen({ x: 0.8, y: 0.75 }, DEFAULT_BOX, view)).toEqual({ x: 0, y: 600 });
    const mid = toScreen({ x: 0.5, y: 0.45 }, DEFAULT_BOX, view);
    expect(mid.x).toBeCloseTo(500, 9);
    expect(mid.y).toBeCloseTo(300, 9);
  });

  test("points outside the box clamp to the edge", () => {
    expect(toScreen({ x: -1, y: 2 }, DEFAULT_BOX, view)).toEqual({ x: 1000, y: 600 });
    expect(toScreen({ x: 0.99, y: 0 }, DEFAULT_BOX, view)).toEqual({ x: 0, y: 0 });
  });
});

describe("pickHands", () => {
  const right = makeHand("point", { cx: 0.3, cy: 0.5, size: 0.2, handedness: "Right" });
  const left = makeHand("point", { cx: 0.7, cy: 0.5, size: 0.2, handedness: "Left" });

  test("no hands", () => {
    expect(pickHands({ t: 0, hands: [] }, "Right")).toEqual({ primary: null, secondary: null });
  });

  test("one hand drives the cursor whatever its side", () => {
    expect(pickHands({ t: 0, hands: [left] }, "Right").primary).toBe(left);
  });

  test("with two, the dominant hand is primary", () => {
    expect(pickHands({ t: 0, hands: [left, right] }, "Right")).toEqual({
      primary: right,
      secondary: left,
    });
    expect(pickHands({ t: 0, hands: [left, right] }, "Left")).toEqual({
      primary: left,
      secondary: right,
    });
  });
});
