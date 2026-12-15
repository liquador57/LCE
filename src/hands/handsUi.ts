// Hands in the explorer (spec-explorer.md sections 4.4 to 4.8): the camera switch, the hand cursor, the
// hint bar and the dominant-hand setting, wired to the gesture state machine. Tracker frames go through
// stepGestures -> gestureActions -> ExplorerApi.dispatch (or a click on a control), exactly as a mouse would.
//
// Dev builds also expose window.__lceInjectHands(frames), which feeds recorded or synthetic landmark frames
// through the same path without a camera (the e2e tests use it), and a "Record 5 s" button.

import type { ExplorerApi } from "../ui/explorerApp";
import { gestureActions, hintFor, type HandAction, type Target } from "./adapter";
import { mountHandControls } from "./handControls";
import { gestureConfig, initialGestures, stepGestures, type CursorMode } from "./gestures";
import type { HandFrame } from "./landmarks";
import { serializeFrames } from "./recorder";

declare global {
  interface Window {
    /** Dev server only: feeds landmark frames through the gesture pipeline as if they came from the camera. */
    __lceInjectHands?: (frames: HandFrame[]) => Promise<void>;
  }
}

const DOMINANT_KEY = "lce.dominantHand";
/** Controls a hand tap may press. */
const CONTROL = "button, a[href], [role='option'], .search-results li, input, label";

export type HandsLink = { dispose(): void };

function storedDominant(): "Left" | "Right" {
  try {
    return localStorage.getItem(DOMINANT_KEY) === "Left" ? "Left" : "Right";
  } catch {
    return "Right";
  }
}

export function mountHands(api: ExplorerApi): HandsLink {
  let dominant = storedDominant();
  let gestures = initialGestures();
  let tracking = false;

  // ---- cursor and hint bar ---------------------------------------------------------------------
  const cursor = document.createElement("div");
  cursor.className = "hand-cursor";
  cursor.hidden = true;
  cursor.setAttribute("aria-hidden", "true");
  const hint = document.createElement("div");
  hint.className = "hand-hint";
  hint.hidden = true;
  hint.setAttribute("role", "status");
  hint.setAttribute("aria-live", "polite");
  document.body.append(cursor);
  api.layer.append(hint);
  let lastHint = "";
  let mode: CursorMode | "hidden" = "hidden";
  let hoveredControl: Element | null = null;

  const setHint = (text: string): void => {
    if (text === lastHint) return; // announced once per change, never per frame
    lastHint = text;
    hint.textContent = text;
  };

  /** What is under a viewport point, looking past the cursor itself. */
  const at = (x: number, y: number): Target => {
    const el = document.elementFromPoint(x, y);
    if (!el) return { kind: "none" };
    if (el === api.canvas) {
      const r = api.canvas.getBoundingClientRect();
      return { kind: "map", x: x - r.left, y: y - r.top };
    }
    return el.closest(CONTROL) ? { kind: "control" } : { kind: "none" };
  };
  const toMap = (x: number, y: number): { x: number; y: number } => {
    const r = api.canvas.getBoundingClientRect();
    return { x: x - r.left, y: y - r.top };
  };

  const apply = (a: HandAction): void => {
    switch (a.type) {
      case "command":
        api.dispatch(a.cmd);
        return;
      case "click": {
        const el = document.elementFromPoint(a.x, a.y)?.closest(CONTROL);
        if (el instanceof HTMLElement) {
          if (el instanceof HTMLInputElement && el.type === "text") el.focus();
          else el.click();
        }
        return;
      }
      case "cursor": {
        cursor.hidden = false;
        cursor.style.transform = `translate(${a.x}px, ${a.y}px)`;
        cursor.dataset.mode = a.mode;
        cursor.style.setProperty("--progress", String(a.progress));
        mode = a.mode;
        const control = document.elementFromPoint(a.x, a.y)?.closest(CONTROL) ?? null;
        if (control !== hoveredControl) {
          hoveredControl?.classList.remove("hand-hover");
          control?.classList.add("hand-hover");
          hoveredControl = control;
        }
        return;
      }
      case "hideCursor":
        cursor.hidden = true;
        mode = "hidden";
        hoveredControl?.classList.remove("hand-hover");
        hoveredControl = null;
        return;
    }
  };

  function onFrame(f: HandFrame): void {
    const cfg = gestureConfig({ w: window.innerWidth, h: window.innerHeight }, { dominant });
    const r = stepGestures(gestures, f, cfg);
    gestures = r.s;
    for (const e of r.events) for (const a of gestureActions(e, at, toMap)) apply(a);
    recording?.push(f);
    setHint(
      hintFor({ mode, overCard: api.hovered() !== null, overControl: hoveredControl !== null }),
    );
  }

  function off(): void {
    tracking = false;
    gestures = initialGestures();
    apply({ type: "hideCursor" });
    api.dispatch({ type: "unhover" });
    hint.hidden = true;
    lastHint = "";
  }

  // Tracking rate and inference time, for checking a real webcam (localStorage["lce.handsDebug"] = "1").
  const debug = document.createElement("div");
  debug.className = "hands-debug";
  let showDebug = false;
  try {
    showDebug = localStorage.getItem("lce.handsDebug") === "1";
  } catch {
    // no storage: no debug readout
  }
  debug.hidden = true;
  api.layer.append(debug);
  const times: number[] = [];
  const infer: number[] = [];
  const measure = (f: HandFrame, inferMs: number): void => {
    if (!showDebug) return;
    times.push(f.t);
    infer.push(inferMs);
    if (times.length > 30) times.shift();
    if (infer.length > 30) infer.shift();
    const span = (times[times.length - 1] ?? 0) - (times[0] ?? 0);
    const fps = span > 0 ? ((times.length - 1) * 1000) / span : 0;
    const sorted = [...infer].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    debug.hidden = false;
    debug.textContent = `${fps.toFixed(0)} fps · ${median.toFixed(1)} ms · ${f.hands.map((h) => h.handedness).join(" + ") || "no hand"}`;
  };

  const controls = mountHandControls(api.toolbar, api.layer, {
    say: api.say,
    onFrame: (f, inferMs) => {
      measure(f, inferMs);
      if (!tracking) {
        tracking = true;
        hint.hidden = false;
      }
      onFrame(f);
    },
    onOff: off,
  });

  // ---- dominant hand: a small switch next to the preview ------------------------------------------
  const handBtn = document.createElement("button");
  handBtn.type = "button";
  handBtn.className = "tool-btn hands-dominant";
  const showHand = (): void => {
    handBtn.textContent = dominant === "Right" ? "Right hand leads" : "Left hand leads";
    handBtn.setAttribute("aria-label", `Cursor hand: ${dominant.toLowerCase()}. Press to switch.`);
  };
  handBtn.addEventListener("click", () => {
    dominant = dominant === "Right" ? "Left" : "Right";
    try {
      localStorage.setItem(DOMINANT_KEY, dominant);
    } catch {
      // storage refused (private mode): the choice lasts for this page only
    }
    showHand();
  });
  showHand();
  api.toolbar.querySelector(".hands-controls")?.append(handBtn);

  // ---- dev only: record landmarks; inject frames --------------------------------------------------
  let recording: HandFrame[] | null = null;
  const record = document.createElement("button");
  if (import.meta.env.DEV) {
    record.type = "button";
    record.className = "tool-btn hands-record";
    record.textContent = "Record 5 s";
    record.title = "Save 5 seconds of landmark numbers (no images) as a test fixture";
    record.addEventListener("click", () => {
      recording = [];
      record.disabled = true;
      setTimeout(() => {
        const frames = recording ?? [];
        recording = null;
        record.disabled = false;
        const url = URL.createObjectURL(
          new Blob([serializeFrames(frames)], { type: "application/json" }),
        );
        const a = document.createElement("a");
        a.href = url;
        a.download = `hands-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      }, 5000);
    });
    api.toolbar.querySelector(".hands-controls")?.append(record);
    window.__lceInjectHands = async (frames) => {
      tracking = true;
      hint.hidden = false;
      for (const f of frames) onFrame(f);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
    };
  }

  return {
    dispose() {
      controls.dispose();
      cursor.remove();
      hint.remove();
      debug.remove();
      record.remove();
      hoveredControl?.classList.remove("hand-hover");
      if (import.meta.env.DEV) delete window.__lceInjectHands;
    },
  };
}
