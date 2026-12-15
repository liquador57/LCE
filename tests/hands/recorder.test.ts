import { describe, expect, test } from "vitest";
import { parseFrames, serializeFrames } from "../../src/hands/recorder";
import { makeHand, sequence } from "../helpers/handPose";

const frames = sequence(30, [
  { t: 0, hands: [makeHand("point", { cx: 0.5, cy: 0.7, size: 0.12 })] },
  { t: 100, hands: [makeHand("pinch", { cx: 0.5, cy: 0.7, size: 0.12, handedness: "Left" })] },
]);

describe("recordings", () => {
  test("round trip keeps everything to 4 decimals", () => {
    const back = parseFrames(serializeFrames(frames));
    if ("error" in back) throw new Error(back.error);
    expect(back).toHaveLength(frames.length);
    back.forEach((f, i) => {
      const g = frames[i]!;
      expect(f.t).toBeCloseTo(g.t, 4);
      expect(f.aspect).toBeCloseTo(g.aspect!, 4);
      expect(f.hands[0]!.handedness).toBe(g.hands[0]!.handedness);
      f.hands[0]!.landmarks.forEach((p, j) => {
        expect(Math.abs(p.x - g.hands[0]!.landmarks[j]!.x)).toBeLessThanOrEqual(5e-5);
      });
    });
  });

  test("an image or any unexpected field is rejected", () => {
    const data = JSON.parse(serializeFrames(frames)) as { frames: Record<string, unknown>[] };
    data.frames[0]!.image = "data:image/png;base64,AAAA";
    expect(parseFrames(JSON.stringify(data))).toEqual({ error: "Bad frame." });
    expect(
      parseFrames(JSON.stringify({ format: "lce-hands", version: 1, frames: [], video: 1 })),
    ).toEqual({
      error: "Not a landmark recording.",
    });
  });

  test("wrong format, version or shapes are rejected", () => {
    expect(parseFrames("nope")).toEqual({ error: "Not JSON." });
    expect(parseFrames(JSON.stringify({ format: "x", version: 1, frames: [] }))).toHaveProperty(
      "error",
    );
    const bad = JSON.parse(serializeFrames(frames)) as {
      frames: { hands: { landmarks: unknown[] }[] }[];
    };
    bad.frames[0]!.hands[0]!.landmarks.pop();
    expect(parseFrames(JSON.stringify(bad))).toEqual({ error: "Bad landmarks." });
  });
});
