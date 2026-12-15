// Landmark recordings for tests (spec-explorer.md section 5): numbers only, never images. The dev build's
// "Record 5 s" button saves this format; tests/hands/recorded.test.ts replays every file in
// tests/fixtures/hands/. Pure.

import { LANDMARK_COUNT, type HandFrame, type HandSample } from "./landmarks";

export const RECORDING_FORMAT = "lce-hands";
export const RECORDING_VERSION = 1;

const round = (v: number): number => Math.round(v * 1e4) / 1e4;

/** Serializes frames, rounding to 4 decimals (a tenth of a pixel on a 1,000 px camera image). */
export function serializeFrames(frames: readonly HandFrame[]): string {
  return JSON.stringify({
    format: RECORDING_FORMAT,
    version: RECORDING_VERSION,
    frames: frames.map((f) => ({
      t: round(f.t),
      ...(f.aspect === undefined ? {} : { aspect: round(f.aspect) }),
      hands: f.hands.map((h) => ({
        handedness: h.handedness,
        score: round(h.score),
        landmarks: h.landmarks.map((p) => [round(p.x), round(p.y), round(p.z)]),
      })),
    })),
  });
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const onlyKeys = (o: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(o).every((k) => keys.includes(k));

/** Parses and checks a recording. Anything unexpected (an image field, extra keys) is rejected. */
export function parseFrames(json: string): HandFrame[] | { error: string } {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { error: "Not JSON." };
  }
  if (!isObj(data) || !onlyKeys(data, ["format", "version", "frames"]))
    return { error: "Not a landmark recording." };
  if (data.format !== RECORDING_FORMAT || data.version !== RECORDING_VERSION)
    return { error: "Unknown recording format or version." };
  if (!Array.isArray(data.frames)) return { error: "No frames." };
  const frames: HandFrame[] = [];
  for (const f of data.frames as unknown[]) {
    if (!isObj(f) || !onlyKeys(f, ["t", "aspect", "hands"]) || !isNum(f.t))
      return { error: "Bad frame." };
    if (f.aspect !== undefined && !isNum(f.aspect)) return { error: "Bad aspect." };
    if (!Array.isArray(f.hands)) return { error: "Bad hands." };
    const hands: HandSample[] = [];
    for (const h of f.hands as unknown[]) {
      if (!isObj(h) || !onlyKeys(h, ["handedness", "score", "landmarks"]))
        return { error: "Bad hand." };
      if ((h.handedness !== "Left" && h.handedness !== "Right") || !isNum(h.score))
        return { error: "Bad hand." };
      const lms = h.landmarks;
      if (!Array.isArray(lms) || lms.length !== LANDMARK_COUNT) return { error: "Bad landmarks." };
      const landmarks = [];
      for (const p of lms as unknown[]) {
        if (!Array.isArray(p) || p.length !== 3 || !p.every(isNum))
          return { error: "Bad landmark." };
        landmarks.push({ x: p[0] as number, y: p[1] as number, z: p[2] as number });
      }
      hands.push({ handedness: h.handedness, score: h.score, landmarks });
    }
    frames.push(f.aspect === undefined ? { t: f.t, hands } : { t: f.t, hands, aspect: f.aspect });
  }
  return frames;
}
