// The gesture state machine (spec-explorer.md sections 4.4 to 4.7). Pure: one HandFrame in, the next state
// and a list of events out. Positions are screen pixels.
//
//   point          the cursor follows the index fingertip (One Euro filtered)
//   pinch tap      pinch confirmed for 2 frames, released within 500 ms without moving 20 px -> "tap",
//                  at the spot pointed at 80 ms BEFORE the fingers closed (closing pulls the tip off target)
//   pinch drag     a pinch held longer or moved further -> dragStart, dragMove..., dragEnd
//   two-hand pinch both hands pinching -> "zoom" by the change in distance between the pinch points
//   open palm      held 400 ms -> "back"; it re-arms once the palm has been gone for 300 ms
//   anything else  the cursor freezes (a "clutch": reposition the hand without moving the cursor)
//   no hand        the cursor holds for 300 ms, then is hidden and every gesture in progress is cancelled

import { DEFAULT_ASPECT, LM, type HandFrame, type HandSample, type Lm } from "./landmarks";
import { DEFAULT_BOX, pickHands, toScreen, type ActiveBox } from "./mapping";
import { CURSOR_FILTER, oneEuro, type OneEuroParams, type OneEuroState } from "./oneEuro";
import { classifyPose } from "./pose";

export type GestureConfig = {
  view: { w: number; h: number };
  box: ActiveBox;
  dominant: "Left" | "Right";
  filter: OneEuroParams;
  /** Frames with a hand before the cursor shows (so a false detection does not flash a cursor). */
  appearFrames: number;
  /** How long a lost hand keeps the cursor. */
  lostMs: number;
  /** Consecutive pinch frames before a pinch counts. */
  pinchFrames: number;
  /** A pinch released within this time (and without moving) is a tap. */
  tapMaxMs: number;
  /** Moving this far while pinched starts a drag. */
  dragStartPx: number;
  /** The tap uses where the cursor was this long before the pinch began. */
  prePinchMs: number;
  palmHoldMs: number;
  palmRearmMs: number;
  /** Zoom changes smaller than this fraction are not reported. */
  zoomMinChange: number;
};

export const DEFAULT_GESTURES: Omit<GestureConfig, "view"> = {
  box: DEFAULT_BOX,
  dominant: "Right",
  filter: CURSOR_FILTER,
  appearFrames: 2,
  lostMs: 300,
  pinchFrames: 2,
  tapMaxMs: 500,
  dragStartPx: 20,
  prePinchMs: 80,
  palmHoldMs: 400,
  palmRearmMs: 300,
  zoomMinChange: 0.02,
};

export function gestureConfig(
  view: { w: number; h: number },
  overrides: Partial<Omit<GestureConfig, "view">> = {},
): GestureConfig {
  return { ...DEFAULT_GESTURES, ...overrides, view };
}

export type CursorMode = "point" | "pinch" | "frozen" | "palmHold" | "zoom";

export type GestureEvent =
  | { type: "cursor"; x: number; y: number; mode: CursorMode; progress?: number }
  | { type: "cursorHidden" }
  | { type: "tap"; x: number; y: number }
  | { type: "dragStart"; x: number; y: number }
  | { type: "dragMove"; dx: number; dy: number }
  | { type: "dragEnd" }
  | { type: "zoom"; cx: number; cy: number; factor: number }
  | { type: "back" };

type Pt = { x: number; y: number };
type Filter2 = { x: OneEuroState; y: OneEuroState };

type Pinch =
  /** Confirmed, not yet a drag: `anchor` is the pre-pinch spot, `from` where the cursor was at confirmation. */
  { kind: "pending"; startT: number; anchor: Pt; from: Pt } | { kind: "drag"; last: Pt };

export type GestureState = {
  /** Time a primary hand was last seen, or null. */
  lastSeen: number | null;
  /** Consecutive frames with a primary hand. */
  seenFrames: number;
  filter: Filter2;
  /** Filtered index-tip position on screen (follows the hand even while the shown cursor is frozen). */
  tip: Pt | null;
  /** Where the cursor is drawn; null = hidden. */
  shown: Pt | null;
  /** Recent filtered tip positions, for the pre-pinch spot. */
  history: { t: number; p: Pt }[];
  primaryPinching: boolean;
  secondaryPinching: boolean;
  /** Consecutive frames the primary hand has been pinching, and when that run began. */
  pinchRun: number;
  pinchRunStart: number;
  pinch: Pinch | null;
  /** Set by a zoom: the primary hand must open before its pinch can tap or drag again. */
  pinchSpent: boolean;
  zoom: { a: Pt; b: Pt; fa: Filter2; fb: Filter2 } | null;
  palmStart: number | null;
  palmArmed: boolean;
  /** When the palm was last seen (for re-arming), or null. */
  palmLastSeen: number | null;
};

const NO_FILTER: Filter2 = { x: null, y: null };

export function initialGestures(): GestureState {
  return {
    lastSeen: null,
    seenFrames: 0,
    filter: NO_FILTER,
    tip: null,
    shown: null,
    history: [],
    primaryPinching: false,
    secondaryPinching: false,
    pinchRun: 0,
    pinchRunStart: 0,
    pinch: null,
    pinchSpent: false,
    zoom: null,
    palmStart: null,
    palmArmed: true,
    palmLastSeen: null,
  };
}

function smooth(f: Filter2, p: Pt, t: number, params: OneEuroParams): { f: Filter2; p: Pt } {
  const x = oneEuro(f.x, p.x, t, params);
  const y = oneEuro(f.y, p.y, t, params);
  return { f: { x: x.s, y: y.s }, p: { x: x.y, y: y.y } };
}

/** Where the cursor was `ms` before time `t` (the newest entry at or before then; else the oldest). */
function before(history: { t: number; p: Pt }[], t: number, ms: number): Pt | null {
  let found: Pt | null = history[0]?.p ?? null;
  for (const h of history) if (h.t <= t - ms) found = h.p;
  return found;
}

const lmAt = (h: HandSample, i: number): Lm => h.landmarks[i] as Lm;
const pinchPoint = (h: HandSample): Pt => {
  const a = lmAt(h, LM.THUMB_TIP);
  const b = lmAt(h, LM.INDEX_TIP);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};

export function stepGestures(
  s0: GestureState,
  frame: HandFrame,
  cfg: GestureConfig,
): { s: GestureState; events: GestureEvent[] } {
  const events: GestureEvent[] = [];
  const s: GestureState = { ...s0 };
  const t = frame.t;
  const aspect = frame.aspect ?? DEFAULT_ASPECT;
  const { primary, secondary } = pickHands(frame, cfg.dominant);

  // ---- no hand ---------------------------------------------------------------------------
  if (!primary) {
    if (s.lastSeen !== null && t - s.lastSeen > cfg.lostMs) {
      if (s.pinch?.kind === "drag") events.push({ type: "dragEnd" });
      if (s.shown) events.push({ type: "cursorHidden" });
      return { s: { ...initialGestures(), palmArmed: s.palmArmed }, events };
    }
    return { s, events };
  }

  // ---- a hand: track the fingertip ---------------------------------------------------------
  s.lastSeen = t;
  s.seenFrames += 1;
  const raw = toScreen(lmAt(primary, LM.INDEX_TIP), cfg.box, cfg.view);
  const sm = smooth(s.filter, raw, t, cfg.filter);
  s.filter = sm.f;
  s.tip = sm.p;
  s.history = [...s.history.filter((h) => h.t >= t - 300), { t, p: sm.p }];

  const pose = classifyPose(primary, s.primaryPinching, aspect);
  s.primaryPinching = pose === "pinch";
  const secondPose = secondary ? classifyPose(secondary, s.secondaryPinching, aspect) : "other";
  s.secondaryPinching = secondPose === "pinch";

  if (s.seenFrames < cfg.appearFrames) return { s, events };
  if (!s.shown) s.shown = sm.p;

  // ---- two-hand zoom ----------------------------------------------------------------------
  if (s.primaryPinching && s.secondaryPinching && secondary) {
    if (s.pinch?.kind === "drag") events.push({ type: "dragEnd" });
    s.pinch = null;
    s.pinchSpent = true;
    const ra = toScreen(pinchPoint(primary), cfg.box, cfg.view);
    const rb = toScreen(pinchPoint(secondary), cfg.box, cfg.view);
    const fa = smooth(s.zoom?.fa ?? NO_FILTER, ra, t, cfg.filter);
    const fb = smooth(s.zoom?.fb ?? NO_FILTER, rb, t, cfg.filter);
    if (!s.zoom) {
      s.zoom = { a: fa.p, b: fb.p, fa: fa.f, fb: fb.f };
    } else {
      const d0 = Math.hypot(s.zoom.b.x - s.zoom.a.x, s.zoom.b.y - s.zoom.a.y);
      const d1 = Math.hypot(fb.p.x - fa.p.x, fb.p.y - fa.p.y);
      const factor = d0 > 1e-6 && d1 > 1e-6 ? d1 / d0 : 1;
      if (Math.abs(factor - 1) >= cfg.zoomMinChange) {
        events.push({
          type: "zoom",
          cx: (fa.p.x + fb.p.x) / 2,
          cy: (fa.p.y + fb.p.y) / 2,
          factor,
        });
        s.zoom = { a: fa.p, b: fb.p, fa: fa.f, fb: fb.f };
      } else {
        s.zoom = { ...s.zoom, fa: fa.f, fb: fb.f };
      }
    }
    events.push({ type: "cursor", ...(s.shown as Pt), mode: "zoom" });
    return { s, events };
  }
  s.zoom = null;

  // ---- one hand: pinch ----------------------------------------------------------------------
  if (s.primaryPinching) {
    if (s.pinchRun === 0) s.pinchRunStart = t;
    s.pinchRun += 1;
    if (s.pinchSpent) {
      events.push({ type: "cursor", ...(s.shown as Pt), mode: "frozen" });
      return { s, events };
    }
    if (!s.pinch && s.pinchRun >= cfg.pinchFrames) {
      const anchor = before(s.history, s.pinchRunStart, cfg.prePinchMs) ?? sm.p;
      s.pinch = { kind: "pending", startT: s.pinchRunStart, anchor, from: sm.p };
    }
    const p = s.pinch;
    if (p?.kind === "pending") {
      const moved = Math.hypot(sm.p.x - p.from.x, sm.p.y - p.from.y);
      if (moved >= cfg.dragStartPx || t - p.startT > cfg.tapMaxMs) {
        events.push({ type: "dragStart", x: p.anchor.x, y: p.anchor.y });
        s.pinch = { kind: "drag", last: p.from };
      } else {
        s.shown = p.anchor; // show the spot the tap will hit
      }
    }
    const d = s.pinch;
    if (d?.kind === "drag") {
      const dx = sm.p.x - d.last.x;
      const dy = sm.p.y - d.last.y;
      if (dx !== 0 || dy !== 0) events.push({ type: "dragMove", dx, dy });
      s.pinch = { kind: "drag", last: sm.p };
      s.shown = sm.p;
    }
    events.push({ type: "cursor", ...(s.shown as Pt), mode: "pinch" });
    return { s, events };
  }

  // ---- the pinch (if any) was released -----------------------------------------------------
  s.pinchRun = 0;
  s.pinchSpent = false;
  const released = s.pinch;
  s.pinch = null;
  if (released?.kind === "pending") {
    events.push({ type: "tap", x: released.anchor.x, y: released.anchor.y });
  } else if (released?.kind === "drag") {
    events.push({ type: "dragEnd" });
  }

  // ---- open palm -----------------------------------------------------------------------------
  if (pose === "openPalm") {
    s.palmLastSeen = t;
    if (s.palmArmed) {
      if (s.palmStart === null) s.palmStart = t;
      const progress = Math.min(1, (t - s.palmStart) / cfg.palmHoldMs);
      events.push({ type: "cursor", ...(s.shown as Pt), mode: "palmHold", progress });
      if (progress >= 1) {
        events.push({ type: "back" });
        s.palmArmed = false;
        s.palmStart = null;
      }
    } else {
      events.push({ type: "cursor", ...(s.shown as Pt), mode: "frozen" });
    }
    return { s, events };
  }
  s.palmStart = null;
  if (!s.palmArmed && s.palmLastSeen !== null && t - s.palmLastSeen >= cfg.palmRearmMs) {
    s.palmArmed = true;
  }

  // ---- point, or anything else (frozen) ------------------------------------------------------
  if (pose === "point") {
    s.shown = sm.p;
    events.push({ type: "cursor", ...sm.p, mode: "point" });
  } else {
    events.push({ type: "cursor", ...(s.shown as Pt), mode: "frozen" });
  }
  return { s, events };
}
