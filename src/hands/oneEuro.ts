// The One Euro filter (Casiez, Roussel and Vogel, CHI 2012), written from the published description:
// a low-pass filter whose cutoff rises with speed, so a still hand is steady and a fast one does not lag.
// Pure: the caller keeps the state.

export type OneEuroParams = {
  /** Cutoff (Hz) when still: lower = steadier. */
  minCutoff: number;
  /** How fast the cutoff rises with speed: higher = less lag. */
  beta: number;
  /** Cutoff (Hz) for the speed estimate itself. */
  dCutoff: number;
};

/** x: last filtered value, dx: last filtered speed (units/s), t: its time in ms. */
export type OneEuroState = { x: number; dx: number; t: number } | null;

/**
 * Values for a cursor in screen pixels at about 30 fps (spec-explorer.md section 4.5), picked with
 * tests/hands/oneEuro.test.ts: +/-3 px of jitter on a still hand becomes about 1.5 px, and a 1,000 px/s
 * sweep lags by about 11 px (a third of a frame's motion).
 */
export const CURSOR_FILTER: OneEuroParams = { minCutoff: 0.5, beta: 0.01, dCutoff: 1.0 };

/** Smoothing factor of a first-order low-pass filter for this cutoff and time step. */
function alpha(cutoffHz: number, dtSeconds: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSeconds);
}

export function oneEuro(
  s: OneEuroState,
  x: number,
  tMs: number,
  p: OneEuroParams,
): { s: OneEuroState; y: number } {
  if (s === null) return { s: { x, dx: 0, t: tMs }, y: x };
  // A repeated or out-of-order timestamp: treat it as a very short step instead of dividing by zero.
  const dt = Math.max((tMs - s.t) / 1000, 1e-3);
  const rawDx = (x - s.x) / dt;
  const dx = s.dx + alpha(p.dCutoff, dt) * (rawDx - s.dx);
  const cutoff = p.minCutoff + p.beta * Math.abs(dx);
  const y = s.x + alpha(cutoff, dt) * (x - s.x);
  return { s: { x: y, dx, t: Math.max(tMs, s.t) }, y };
}
