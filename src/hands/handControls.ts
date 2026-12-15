// The camera switch, the "Camera on" indicator and the optional preview (spec-explorer.md sections 4.8, 5).
// The camera is off until the user presses "Turn on camera"; that choice is never saved.
// The element's data-status attribute ("off" | "starting" | "tracking" | "error") lets tests see the state
// in production builds, where no test hooks exist.

import { cameraUnavailableReason } from "./cameraErrors";
import type { HandFrame } from "./landmarks";
import { HandsSession, type HandsStatus } from "./session";

export type HandControls = {
  /** The live session (null before the first start). */
  readonly session: HandsSession;
  /** Turns the camera off and removes everything this mounted. */
  dispose(): void;
};

export type HandControlsOptions = {
  /** Status line + screen-reader announcement. */
  say(text: string): void;
  /** Every tracker result. */
  onFrame(f: HandFrame, inferMs: number): void;
  /** Called when tracking stops (so the cursor can be hidden). */
  onOff(): void;
};

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.textContent = text;
  b.addEventListener("click", onClick);
  return b;
}

export function mountHandControls(
  toolbar: HTMLElement,
  layer: HTMLElement,
  opts: HandControlsOptions,
): HandControls {
  const box = document.createElement("div");
  box.className = "hands-controls";
  box.dataset.status = "off";

  const onBtn = button("tool-btn camera-on-btn", "Turn on camera", () => void session.start());
  const reason = cameraUnavailableReason({
    isSecureContext: window.isSecureContext,
    hasMediaDevices: typeof navigator.mediaDevices?.getUserMedia === "function",
  });
  if (reason) {
    onBtn.disabled = true;
    onBtn.title = reason;
  } else {
    onBtn.title = "Use your hands through the webcam. Nothing leaves this browser.";
  }

  // Shown only while the camera is on: a red dot, "Camera on", and the off switch.
  const pill = document.createElement("span");
  pill.className = "camera-pill";
  pill.setAttribute("role", "status");
  const dot = document.createElement("span");
  dot.className = "camera-dot";
  dot.setAttribute("aria-hidden", "true");
  pill.append(dot, document.createTextNode("Camera on"));
  const offBtn = button("tool-btn camera-off-btn", "Turn off", () => session.stop());
  pill.hidden = true;
  offBtn.hidden = true;
  box.append(onBtn, pill, offBtn);
  toolbar.prepend(box);

  // Preview: the mirrored video in a corner, with a hide button.
  const preview = document.createElement("div");
  preview.className = "hands-preview";
  preview.hidden = true;
  const hidePreview = button("tool-btn hands-preview-hide", "Hide preview", () => {
    previewWanted = false;
    preview.hidden = true;
  });
  let previewWanted = true;
  layer.append(preview);

  const show = (s: HandsStatus): void => {
    box.dataset.status = s.kind;
    if (s.kind === "tracking") box.dataset.delegate = s.delegate;
    const on = s.kind === "starting" || s.kind === "tracking";
    onBtn.hidden = on;
    pill.hidden = !on;
    offBtn.hidden = !on;
    if (s.kind === "starting") onBtn.disabled = true;
    else if (!reason) onBtn.disabled = false;
    const video = session.video;
    if (s.kind === "tracking" && video && previewWanted) {
      video.className = "hands-preview-video";
      preview.replaceChildren(video, hidePreview);
      preview.hidden = false;
    } else if (!on) {
      preview.replaceChildren();
      preview.hidden = true;
      previewWanted = true; // every new session starts with the preview shown
    }
  };

  const session = new HandsSession({
    onStatus: (s) => {
      show(s);
      if (s.kind === "tracking") opts.say("Camera on. Point to move the cursor.");
      else if (s.kind === "error") opts.say(s.message);
      else if (s.kind === "off") {
        opts.say("Camera off");
        opts.onOff();
      }
    },
    onFrame: opts.onFrame,
  });

  return {
    session,
    dispose: () => {
      session.stop();
      box.remove();
      preview.remove();
    },
  };
}
