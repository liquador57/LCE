// Hand poses from landmarks (spec-explorer.md section 4.4). Pure geometry: every threshold is relative to
// the hand's own size, so the same pose is recognized near and far from the camera.
//
// Landmarks are normalized image coordinates, whose x and y units differ when the image is not square;
// `aspect` (width / height) scales x so that distances are measured in one unit.

import { DEFAULT_ASPECT, LM, type HandSample, type Lm } from "./landmarks";

/** A pinch starts below this ratio of thumb-to-index distance to hand size ... */
export const PINCH_ENTER = 0.25;
/** ... and ends above this one (hysteresis, so it does not flicker at the edge). */
export const PINCH_LEAVE = 0.4;
/** A finger is extended when its tip is this much farther from the wrist than its middle joint. */
const EXTENDED = 1.15;
/** The thumb is out when its tip is this far (in hand sizes) from the pinky's base. */
const THUMB_OUT = 0.9;
/** An open palm's index and pinky tips are at least this far apart (in hand sizes). */
const PALM_SPREAD = 1.2;

export type Pose = "point" | "pinch" | "openPalm" | "other";

function dist(a: Lm, b: Lm, aspect: number): number {
  return Math.hypot((a.x - b.x) * aspect, a.y - b.y);
}

const at = (h: HandSample, i: number): Lm => h.landmarks[i] as Lm;

/** Wrist to middle-finger MCP: the yardstick for every other measure. */
export function handSize(h: HandSample, aspect = DEFAULT_ASPECT): number {
  return dist(at(h, LM.WRIST), at(h, LM.MIDDLE_MCP), aspect);
}

export function extendedFingers(
  h: HandSample,
  aspect = DEFAULT_ASPECT,
): { thumb: boolean; index: boolean; middle: boolean; ring: boolean; pinky: boolean } {
  const wrist = at(h, LM.WRIST);
  const out = (tip: number, pip: number): boolean =>
    dist(wrist, at(h, tip), aspect) > EXTENDED * dist(wrist, at(h, pip), aspect);
  return {
    thumb: dist(at(h, LM.THUMB_TIP), at(h, LM.PINKY_MCP), aspect) > THUMB_OUT * handSize(h, aspect),
    index: out(LM.INDEX_TIP, LM.INDEX_PIP),
    middle: out(LM.MIDDLE_TIP, LM.MIDDLE_PIP),
    ring: out(LM.RING_TIP, LM.RING_PIP),
    pinky: out(LM.PINKY_TIP, LM.PINKY_PIP),
  };
}

/** Thumb tip to index tip, in hand sizes. */
export function pinchRatio(h: HandSample, aspect = DEFAULT_ASPECT): number {
  const size = handSize(h, aspect);
  return size > 0 ? dist(at(h, LM.THUMB_TIP), at(h, LM.INDEX_TIP), aspect) / size : Infinity;
}

/**
 * The pose of one hand. `wasPinching` selects the pinch threshold (enter below PINCH_ENTER, stay until
 * above PINCH_LEAVE). A pinch wins over everything else; anything that is not a pinch, an open palm or a
 * pointing hand is "other" (the cursor freezes, spec section 4.4).
 */
export function classifyPose(h: HandSample, wasPinching: boolean, aspect = DEFAULT_ASPECT): Pose {
  if (pinchRatio(h, aspect) < (wasPinching ? PINCH_LEAVE : PINCH_ENTER)) return "pinch";
  const f = extendedFingers(h, aspect);
  if (f.thumb && f.index && f.middle && f.ring && f.pinky) {
    const spread = dist(at(h, LM.INDEX_TIP), at(h, LM.PINKY_TIP), aspect);
    if (spread > PALM_SPREAD * handSize(h, aspect)) return "openPalm";
  }
  if (f.index && !f.middle && !f.ring && !f.pinky) return "point";
  return "other";
}
