// From camera coordinates to the screen (spec-explorer.md sections 4.5 and 4.6). Pure.

import type { HandFrame, HandSample } from "./landmarks";

/** The part of the camera image that maps to the whole viewport (unmirrored normalized coordinates). */
export type ActiveBox = { x0: number; y0: number; x1: number; y1: number };

/** The central box: you never have to reach the edge of the camera's view to reach the edge of the screen. */
export const DEFAULT_BOX: ActiveBox = { x0: 0.2, y0: 0.15, x1: 0.8, y1: 0.75 };

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

/** A camera point to screen pixels: mirrored (move your hand right, the cursor goes right), clamped. */
export function toScreen(
  p: { x: number; y: number },
  box: ActiveBox,
  view: { w: number; h: number },
): { x: number; y: number } {
  const u = (p.x - box.x0) / (box.x1 - box.x0);
  const v = (p.y - box.y0) / (box.y1 - box.y0);
  return { x: (1 - clamp01(u)) * view.w, y: clamp01(v) * view.h };
}

/**
 * The hand that drives the cursor and the other one. With one hand it is primary whatever its handedness;
 * with two, the dominant hand is primary. (MediaPipe's handedness is the subject's own hand.)
 */
export function pickHands(
  f: HandFrame,
  dominant: "Left" | "Right",
): { primary: HandSample | null; secondary: HandSample | null } {
  const [a, b] = f.hands;
  if (!a) return { primary: null, secondary: null };
  if (!b) return { primary: a, secondary: null };
  return a.handedness !== dominant && b.handedness === dominant
    ? { primary: b, secondary: a }
    : { primary: a, secondary: b };
}
