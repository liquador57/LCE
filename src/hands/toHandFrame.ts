// Turns a MediaPipe HandLandmarkerResult into our HandFrame (pure; used by the tracker worker).

import { LANDMARK_COUNT, type HandFrame, type HandSample } from "./landmarks";

/** The parts of HandLandmarkerResult we read. */
export type LandmarkerResultLike = {
  landmarks: readonly (readonly { x: number; y: number; z: number }[])[];
  handedness: readonly (readonly { categoryName: string; score: number }[])[];
};

export function toHandFrame(t: number, r: LandmarkerResultLike, aspect?: number): HandFrame {
  const hands: HandSample[] = [];
  r.landmarks.forEach((points, i) => {
    const label = r.handedness[i]?.[0];
    if (points.length !== LANDMARK_COUNT || !label) return;
    if (label.categoryName !== "Left" && label.categoryName !== "Right") return;
    hands.push({
      handedness: label.categoryName,
      score: label.score,
      landmarks: points.map((p) => ({ x: p.x, y: p.y, z: p.z })),
    });
  });
  return aspect === undefined ? { t, hands } : { t, hands, aspect };
}
