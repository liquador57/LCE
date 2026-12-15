import { describe, expect, test } from "vitest";
import {
  gestureConfig,
  initialGestures,
  stepGestures,
  type GestureEvent,
} from "../../src/hands/gestures";
import { LM, type HandFrame, type HandSample } from "../../src/hands/landmarks";
import { DEFAULT_BOX, toScreen } from "../../src/hands/mapping";
import { makeHand, sequence, type HandOptions, type PoseName } from "../helpers/handPose";

const view = { w: 1000, h: 600 };
const cfg = gestureConfig(view);
type Timed = GestureEvent & { t: number };

function run(frames: HandFrame[], c = cfg): Timed[] {
  let s = initialGestures();
  const out: Timed[] = [];
  for (const f of frames) {
    const r = stepGestures(s, f, c);
    s = r.s;
    for (const e of r.events) out.push({ ...e, t: f.t });
  }
  return out;
}

const hand = (pose: PoseName, o: Partial<HandOptions> = {}): HandSample =>
  makeHand(pose, { cx: 0.5, cy: 0.75, size: 0.12, ...o });
const tipOnScreen = (h: HandSample) => toScreen(h.landmarks[LM.INDEX_TIP]!, DEFAULT_BOX, view);
const only = <K extends GestureEvent["type"]>(ev: Timed[], type: K) =>
  ev.filter((e): e is Extract<Timed, { type: K }> => e.type === type);
const near = (a: { x: number; y: number }, b: { x: number; y: number }, px: number) =>
  Math.hypot(a.x - b.x, a.y - b.y) <= px;

describe("cursor", () => {
  test("pointing moves the cursor with the index tip; it appears after 2 frames", () => {
    const a = hand("point", { cx: 0.45 });
    const b = hand("point", { cx: 0.55 });
    const ev = run(
      sequence(30, [
        { t: 0, hands: [a] },
        { t: 1000, hands: [b] },
      ]),
    );
    const cursors = only(ev, "cursor");
    expect(cursors[0]?.t).toBeCloseTo(33.3, 0); // not on the very first frame
    expect(cursors.every((c) => c.mode === "point")).toBe(true);
    expect(cursors.at(-1)!.x).toBeLessThan(cursors[0]!.x); // the camera image is mirrored on screen
    expect(near(cursors.at(-1)!, tipOnScreen(b), 15)).toBe(true);
  });

  test("a fist freezes the cursor where it was", () => {
    const p = hand("point");
    const f = hand("fist", { cx: 0.6 });
    const ev = run(
      sequence(30, [
        { t: 0, hands: [p] },
        { t: 300, hands: [f] },
        { t: 600, hands: [f] },
      ]),
    );
    const frozen = only(ev, "cursor").filter((c) => c.mode === "frozen");
    expect(frozen.length).toBeGreaterThan(3);
    const first = frozen[0]!;
    expect(frozen.every((c) => c.x === first.x && c.y === first.y)).toBe(true);
  });

  test("a short gap keeps the cursor; a long one hides it; it comes back at the new place", () => {
    const p = hand("point", { cx: 0.4 });
    const q = hand("point", { cx: 0.6 });
    const ev = run([
      ...sequence(30, [
        { t: 0, hands: [p] },
        { t: 200, hands: [p] },
      ]),
      { t: 450, hands: [] }, // 250 ms after the last hand: still kept
      { t: 520, hands: [] }, // 320 ms: lost
      ...sequence(30, [
        { t: 600, hands: [q] },
        { t: 700, hands: [q] },
      ]),
    ]);
    const hidden = only(ev, "cursorHidden");
    expect(hidden.map((e) => e.t)).toEqual([520]);
    const back = only(ev, "cursor").filter((c) => c.t >= 600);
    expect(near(back[0]!, tipOnScreen(q), 2)).toBe(true); // no slide from the old spot
  });
});

describe("pinch", () => {
  const p = hand("point");
  const pinch = hand("pinch");

  test("a quick pinch is one tap at the spot pointed at before the fingers closed", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [p] },
        { t: 400, hands: [p] },
        { t: 466, hands: [pinch] }, // fingers close over two frames
        { t: 600, hands: [pinch] },
        { t: 633, hands: [p] },
        { t: 800, hands: [p] },
      ]),
    );
    const taps = only(ev, "tap");
    expect(taps).toHaveLength(1);
    expect(near(taps[0]!, tipOnScreen(p), 3)).toBe(true);
    expect(only(ev, "dragStart")).toEqual([]);
  });

  test("a single-frame pinch is noise: no tap", () => {
    const frames = sequence(30, [
      { t: 0, hands: [p] },
      { t: 300, hands: [p] },
    ]);
    frames.push({ t: 333, hands: [pinch], aspect: 4 / 3 });
    frames.push(
      ...sequence(30, [
        { t: 366, hands: [p] },
        { t: 600, hands: [p] },
      ]),
    );
    expect(only(run(frames), "tap")).toEqual([]);
  });

  test("a pinch held still for 600 ms is a drag, not a tap", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [p] },
        { t: 300, hands: [p] },
        { t: 333, hands: [pinch] },
        { t: 1000, hands: [pinch] },
        { t: 1033, hands: [p] },
        { t: 1200, hands: [p] },
      ]),
    );
    expect(only(ev, "tap")).toEqual([]);
    expect(ev.filter((e) => e.type.startsWith("drag")).map((e) => e.type)).toEqual(
      expect.arrayContaining(["dragStart", "dragEnd"]),
    );
  });

  test("a pinch that moves is a drag; the moves add up to the hand's motion", () => {
    const pinchB = hand("pinch", { cx: 0.42 });
    const ev = run(
      sequence(30, [
        { t: 0, hands: [p] },
        { t: 300, hands: [p] },
        { t: 333, hands: [pinch] },
        { t: 433, hands: [pinch] },
        { t: 733, hands: [pinchB] },
        { t: 900, hands: [pinchB] },
        { t: 933, hands: [hand("point", { cx: 0.42 })] },
      ]),
    );
    expect(only(ev, "tap")).toEqual([]);
    expect(only(ev, "dragStart")).toHaveLength(1);
    expect(only(ev, "dragEnd")).toHaveLength(1);
    const dx = only(ev, "dragMove").reduce((s, e) => s + e.dx, 0);
    const expected = tipOnScreen(pinchB).x - tipOnScreen(pinch).x;
    expect(Math.abs(dx - expected)).toBeLessThan(Math.abs(expected) * 0.25);
    expect(Math.sign(dx)).toBe(Math.sign(expected));
  });

  test("losing the hand mid-drag ends the drag without a tap", () => {
    const pinchB = hand("pinch", { cx: 0.45 });
    const ev = run([
      ...sequence(30, [
        { t: 0, hands: [p] },
        { t: 300, hands: [p] },
        { t: 333, hands: [pinch] },
        { t: 633, hands: [pinchB] },
      ]),
      { t: 1000, hands: [] },
    ]);
    expect(only(ev, "dragEnd").map((e) => e.t)).toEqual([1000]);
    expect(only(ev, "tap")).toEqual([]);
  });
});

describe("two-hand zoom", () => {
  const r = (cx: number, pose: PoseName = "pinch") => hand(pose, { cx, handedness: "Right" });
  const l = (cx: number, pose: PoseName = "pinch") => hand(pose, { cx, handedness: "Left" });

  test("two pinching hands moving apart zoom in by their distance ratio", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [r(0.55, "point"), l(0.45, "point")] },
        { t: 200, hands: [r(0.55), l(0.45)] },
        { t: 300, hands: [r(0.55), l(0.45)] },
        { t: 900, hands: [r(0.65), l(0.35)] },
      ]),
    );
    const zooms = only(ev, "zoom");
    expect(zooms.length).toBeGreaterThan(2);
    const total = zooms.reduce((s, z) => s * z.factor, 1);
    // Expected: the growth of the distance between the two pinch points (thumb-index midpoints).
    const pp = (h: HandSample) =>
      toScreen(
        {
          x: (h.landmarks[LM.THUMB_TIP]!.x + h.landmarks[LM.INDEX_TIP]!.x) / 2,
          y: (h.landmarks[LM.THUMB_TIP]!.y + h.landmarks[LM.INDEX_TIP]!.y) / 2,
        },
        DEFAULT_BOX,
        view,
      ).x;
    const ratio = (pp(l(0.35)) - pp(r(0.65))) / (pp(l(0.45)) - pp(r(0.55)));
    expect(ratio).toBeGreaterThan(1.8);
    expect(Math.abs(total - ratio)).toBeLessThan(ratio * 0.1);
    expect(only(ev, "tap")).toEqual([]);
    expect(only(ev, "dragStart")).toEqual([]);
  });

  test("changes under 2% are ignored", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [r(0.55), l(0.45)] },
        { t: 600, hands: [r(0.5505), l(0.4495)] },
      ]),
    );
    expect(only(ev, "zoom")).toEqual([]);
  });

  test("after a zoom, the hand still pinching does not start a drag or tap", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [r(0.55), l(0.45)] },
        { t: 300, hands: [r(0.6), l(0.4)] },
        { t: 333, hands: [r(0.6)] },
        { t: 1200, hands: [r(0.5)] },
        { t: 1233, hands: [r(0.5, "point")] },
      ]),
    );
    expect(only(ev, "zoom").length).toBeGreaterThan(0);
    expect(only(ev, "tap")).toEqual([]);
    expect(only(ev, "dragStart")).toEqual([]);
  });
});

describe("open palm", () => {
  const palm = hand("openPalm");
  const p = hand("point");

  test("held 400 ms it goes back once; the cursor shows the hold's progress", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [p] },
        { t: 100, hands: [palm] },
        { t: 1000, hands: [palm] },
      ]),
    );
    expect(only(ev, "back")).toHaveLength(1);
    const progress = only(ev, "cursor")
      .filter((c) => c.mode === "palmHold")
      .map((c) => c.progress ?? 0);
    expect(progress[0]).toBeLessThan(0.2);
    expect(Math.max(...progress)).toBe(1);
    for (let i = 1; i < progress.length; i++)
      expect(progress[i]!).toBeGreaterThanOrEqual(progress[i - 1]!);
  });

  test("dropping the palm for 300 ms re-arms it", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [palm] },
        { t: 600, hands: [palm] },
        { t: 633, hands: [p] },
        { t: 1000, hands: [p] },
        { t: 1033, hands: [palm] },
        { t: 1600, hands: [palm] },
      ]),
    );
    expect(only(ev, "back")).toHaveLength(2);
  });

  test("a palm dropped too briefly does not fire again", () => {
    const ev = run(
      sequence(30, [
        { t: 0, hands: [palm] },
        { t: 600, hands: [palm] },
        { t: 633, hands: [p] },
        { t: 766, hands: [p] },
        { t: 800, hands: [palm] },
        { t: 1600, hands: [palm] },
      ]),
    );
    expect(only(ev, "back")).toHaveLength(1);
  });
});

test("noisy hands still give exactly one tap for one pinch", () => {
  const noisy = (pose: PoseName, seed: string) => hand(pose, { noise: 0.002, seed });
  const keys = [
    ...[0, 66, 133, 200, 266, 333].map((t) => ({ t, hands: [noisy("point", `a${t}`)] })),
    { t: 400, hands: [noisy("pinch", "b1")] },
    { t: 433, hands: [noisy("pinch", "b2")] },
    { t: 500, hands: [noisy("pinch", "b3")] },
    { t: 533, hands: [noisy("point", "c1")] },
    { t: 800, hands: [noisy("point", "c2")] },
  ];
  expect(only(run(sequence(30, keys)), "tap")).toHaveLength(1);
});
