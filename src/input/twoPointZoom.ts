// Zoom from two moving points: two fingers on a touch screen, or two pinching hands (spec-explorer.md
// section 11). Pure.

export type Pt = { x: number; y: number };

/**
 * Two points moved from (a0, b0) to (a1, b1). `factor` is how much their distance grew; (cx, cy) is their
 * new midpoint (zoom around it); (dx, dy) is how far the midpoint moved (pan with it). Points that start
 * on top of each other give factor 1 instead of dividing by zero.
 */
export function twoPointZoom(
  a0: Pt,
  b0: Pt,
  a1: Pt,
  b1: Pt,
): { factor: number; cx: number; cy: number; dx: number; dy: number } {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const cx = (a1.x + b1.x) / 2;
  const cy = (a1.y + b1.y) / 2;
  return {
    factor: d0 > 1e-6 && d1 > 1e-6 ? d1 / d0 : 1,
    cx,
    cy,
    dx: cx - (a0.x + b0.x) / 2,
    dy: cy - (a0.y + b0.y) / 2,
  };
}
