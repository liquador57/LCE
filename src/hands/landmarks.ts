// Hand-tracking data as the rest of the app sees it (spec-explorer.md section 4.3). Types and constants only.

/** One landmark in normalized image coordinates: x and y in 0..1 (x NOT mirrored), z relative depth. */
export type Lm = { x: number; y: number; z: number };

/**
 * One detected hand. `handedness` is the SUBJECT's hand as MediaPipe reports it (its model card: "Left and
 * Right correspond to the subject's hands, not the viewer").
 */
export type HandSample = { handedness: "Left" | "Right"; score: number; landmarks: Lm[] };

/**
 * One tracker result. `t` in ms, strictly increasing. Empty `hands` = no hand seen. `aspect` is the camera
 * image's width / height: normalized x and y have different pixel sizes, so distances need it (default 4/3).
 */
export type HandFrame = { t: number; hands: HandSample[]; aspect?: number };

/** The camera image we ask for is 640 x 480. */
export const DEFAULT_ASPECT = 4 / 3;

/** MediaPipe's 21 hand landmark indices (from the Hand Landmarker model card). */
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1,
  THUMB_MCP: 2,
  THUMB_IP: 3,
  THUMB_TIP: 4,
  INDEX_MCP: 5,
  INDEX_PIP: 6,
  INDEX_DIP: 7,
  INDEX_TIP: 8,
  MIDDLE_MCP: 9,
  MIDDLE_PIP: 10,
  MIDDLE_DIP: 11,
  MIDDLE_TIP: 12,
  RING_MCP: 13,
  RING_PIP: 14,
  RING_DIP: 15,
  RING_TIP: 16,
  PINKY_MCP: 17,
  PINKY_PIP: 18,
  PINKY_DIP: 19,
  PINKY_TIP: 20,
} as const;

export const LANDMARK_COUNT = 21;
