// TEMPORARY (plan task 6): proves webcam -> tracker -> cursor in the running app. A dot follows the
// index fingertip (mirrored, so moving your hand right moves the dot right). Replaced by the gesture
// pipeline and the real hand cursor in plan task 32.
//
// With localStorage["lce.handsDebug"] = "1" it also shows the tracking rate and inference time.

import { LM, type HandFrame } from "./landmarks";

export type SpikeCursor = {
  onFrame(f: HandFrame, inferMs: number): void;
  hide(): void;
  dispose(): void;
};

export function mountSpikeCursor(layer: HTMLElement): SpikeCursor {
  const dot = document.createElement("div");
  dot.className = "spike-cursor";
  dot.hidden = true;
  dot.setAttribute("aria-hidden", "true");
  const debug = document.createElement("div");
  debug.className = "hands-debug";
  debug.hidden = localStorage.getItem("lce.handsDebug") !== "1";
  layer.append(dot, debug);

  const times: number[] = [];
  const infer: number[] = [];
  return {
    onFrame(f, inferMs) {
      times.push(f.t);
      infer.push(inferMs);
      while (times.length > 30) times.shift();
      while (infer.length > 30) infer.shift();
      const tip = f.hands[0]?.landmarks[LM.INDEX_TIP];
      dot.hidden = !tip;
      if (tip) {
        dot.style.left = `${(1 - tip.x) * window.innerWidth}px`;
        dot.style.top = `${tip.y * window.innerHeight}px`;
      }
      if (!debug.hidden && times.length > 1) {
        const span = (times[times.length - 1] as number) - (times[0] as number);
        const fps = span > 0 ? ((times.length - 1) * 1000) / span : 0;
        const sorted = [...infer].sort((a, b) => a - b);
        const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
        debug.textContent = `${fps.toFixed(0)} fps · ${median.toFixed(1)} ms · ${f.hands.length} hand(s)`;
      }
    },
    hide() {
      dot.hidden = true;
    },
    dispose() {
      dot.remove();
      debug.remove();
    },
  };
}
