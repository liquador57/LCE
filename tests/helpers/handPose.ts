// Synthetic hands for the gesture tests (spec-explorer.md section 14): 21 MediaPipe-style landmarks in a
// few poses, placed, scaled and optionally jittered with seeded noise, and timed sequences of them.
// No camera needed. Shapes are rough but keep the proportions the gesture code relies on.

import { deriveRng } from "../../src/core/rng";
import {
  DEFAULT_ASPECT,
  type HandFrame,
  type HandSample,
  type Lm,
} from "../../src/hands/landmarks";

export type PoseName = "point" | "pinch" | "openPalm" | "fist" | "relaxed";

type P = [number, number];

// Hand units: wrist at (0, 0), middle-finger MCP at (0, -1) (so the hand size is 1), fingers toward -y,
// thumb toward +x (a right hand seen by the camera, palm facing it).
const MCP = {
  index: [0.3, -0.95],
  middle: [0, -1],
  ring: [-0.25, -0.95],
  pinky: [-0.48, -0.85],
} as const;
const SEG = {
  index: [0.42, 0.28, 0.23],
  middle: [0.45, 0.3, 0.25],
  ring: [0.42, 0.28, 0.23],
  pinky: [0.33, 0.22, 0.2],
} as const;
type Finger = keyof typeof MCP;

/** An extended finger, leaning `spread` (x per unit of length) away from the middle finger. */
function extended(f: Finger, spread = 0): P[] {
  const [mx, my] = MCP[f];
  const [a, b, c] = SEG[f];
  const pts: P[] = [];
  let x = mx;
  let y = my;
  for (const len of [a, b, c]) {
    x += spread * len;
    y -= len;
    pts.push([x, y]);
  }
  return pts; // PIP, DIP, TIP
}

/** A curled finger: up to the PIP, then folded back so the tip ends near the MCP. */
function curled(f: Finger): P[] {
  const [mx, my] = MCP[f];
  return [
    [mx, my - 0.35],
    [mx, my - 0.2],
    [mx, my - 0.02],
  ];
}

const THUMB_OUT: P[] = [
  [0.25, -0.2],
  [0.45, -0.4],
  [0.6, -0.6],
  [0.72, -0.78],
];
const THUMB_IN: P[] = [
  [0.22, -0.2],
  [0.35, -0.42],
  [0.3, -0.62],
  [0.12, -0.72],
];

function shape(pose: PoseName): P[] {
  const fingers = (f: Record<Finger, P[]>): P[] => [
    ...([MCP.index, ...f.index] as P[]),
    ...([MCP.middle, ...f.middle] as P[]),
    ...([MCP.ring, ...f.ring] as P[]),
    ...([MCP.pinky, ...f.pinky] as P[]),
  ];
  switch (pose) {
    case "point":
      return [
        [0, 0],
        ...THUMB_IN,
        ...fingers({
          index: extended("index"),
          middle: curled("middle"),
          ring: curled("ring"),
          pinky: curled("pinky"),
        }),
      ];
    case "fist":
      return [
        [0, 0],
        ...THUMB_IN,
        ...fingers({
          index: curled("index"),
          middle: curled("middle"),
          ring: curled("ring"),
          pinky: curled("pinky"),
        }),
      ];
    case "openPalm":
      return [
        [0, 0],
        ...THUMB_OUT,
        ...fingers({
          index: extended("index", 0.15),
          middle: extended("middle"),
          ring: extended("ring", -0.15),
          pinky: extended("pinky", -0.4),
        }),
      ];
    case "relaxed": // index and middle up (a "V"): neither point, pinch nor palm
      return [
        [0, 0],
        ...THUMB_IN,
        ...fingers({
          index: extended("index", 0.1),
          middle: extended("middle"),
          ring: curled("ring"),
          pinky: curled("pinky"),
        }),
      ];
    case "pinch": {
      // Thumb and index tips meet in front of the index MCP; the other fingers stay as in "point".
      const thumb: P[] = [
        [0.25, -0.2],
        [0.45, -0.45],
        [0.5, -0.75],
        [0.46, -1.0],
      ];
      const index: P[] = [
        [0.36, -1.35],
        [0.48, -1.25],
        [0.48, -1.04],
      ];
      return [
        [0, 0],
        ...thumb,
        ...fingers({
          index,
          middle: curled("middle"),
          ring: curled("ring"),
          pinky: curled("pinky"),
        }),
      ];
    }
  }
}

export type HandOptions = {
  /** Wrist position, normalized image coordinates (x not mirrored). */
  cx: number;
  cy: number;
  /** Wrist to middle-finger MCP, in image-height units. */
  size: number;
  handedness?: "Left" | "Right";
  /** Rotation in radians (positive = clockwise on screen). */
  angle?: number;
  /** Uniform jitter added to x and y, in normalized units. */
  noise?: number;
  seed?: string;
  aspect?: number;
};

export function makeHand(pose: PoseName, o: HandOptions): HandSample {
  const aspect = o.aspect ?? DEFAULT_ASPECT;
  const handedness = o.handedness ?? "Right";
  const flip = handedness === "Left" ? -1 : 1;
  const cos = Math.cos(o.angle ?? 0);
  const sin = Math.sin(o.angle ?? 0);
  const rng = o.noise ? deriveRng(o.seed ?? "noise", `hand:${pose}`) : null;
  const jitter = (): number => (rng ? (rng.next() * 2 - 1) * (o.noise as number) : 0);
  const landmarks: Lm[] = shape(pose).map(([hx, hy]) => {
    const x = hx * flip;
    const rx = x * cos - hy * sin;
    const ry = x * sin + hy * cos;
    // Isotropic space (image-height units) -> normalized coordinates (x divided by the aspect).
    return { x: o.cx + (rx * o.size) / aspect + jitter(), y: o.cy + ry * o.size + jitter(), z: 0 };
  });
  return { handedness, score: 0.95, landmarks };
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

function mix(a: HandSample, b: HandSample, k: number): HandSample {
  return {
    handedness: a.handedness,
    score: a.score,
    landmarks: a.landmarks.map((p, i) => {
      const q = b.landmarks[i] as Lm;
      return { x: lerp(p.x, q.x, k), y: lerp(p.y, q.y, k), z: lerp(p.z, q.z, k) };
    }),
  };
}

/**
 * Frames at `fps` from the first keyframe's time to the last one's. Between two keyframes with the same
 * number of hands the hands are interpolated (so a "point" keyframe followed by a "pinch" one closes the
 * fingers gradually); otherwise the earlier keyframe holds until the next one.
 */
export function sequence(
  fps: number,
  keys: { t: number; hands: HandSample[] }[],
  aspect = DEFAULT_ASPECT,
): HandFrame[] {
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return [];
  const step = 1000 / fps;
  const frames: HandFrame[] = [];
  for (let i = 0; first.t + i * step <= last.t + 1e-9; i++) {
    const t = first.t + i * step;
    let k = 0;
    while (k + 1 < keys.length && (keys[k + 1] as { t: number }).t <= t + 1e-9) k++;
    const a = keys[k] as { t: number; hands: HandSample[] };
    const b = keys[k + 1];
    let hands = a.hands;
    if (b && b.hands.length === a.hands.length && a.hands.length > 0) {
      const f = (t - a.t) / (b.t - a.t);
      hands = a.hands.map((h, j) => mix(h, b.hands[j] as HandSample, f));
    }
    frames.push({ t, hands, aspect });
  }
  // The last keyframe always gets a frame of its own, even between two ticks.
  if ((frames.at(-1)?.t ?? -Infinity) < last.t - 1e-9)
    frames.push({ t: last.t, hands: last.hands, aspect });
  return frames;
}
