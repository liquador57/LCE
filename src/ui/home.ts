// The home screen: GitHub input, folder picker, drop zone, progress and errors.
// It knows nothing about workers; it just reports what the user chose through callbacks.

import {
  readDataTransfer,
  readDirectoryHandle,
  readFileList,
  type LocalResultWithRoot,
} from "../scanner/local";
import { WORKER_FAILED_MESSAGE } from "../worker/client";
import type { ProgressStage } from "../worker/protocol";
import { mountContrastToggle } from "./theme";

export const PRIVACY_LINE = "Your folder is read in this browser and never uploaded.";
/** Shown on a `#src=local` link: the link cannot carry the folder, so the user must drop it again. */
export const LOCAL_LINK_NOTE = "Drop the folder this link was made from.";
const NOT_A_FOLDER = "Drop a folder (not individual files).";

/** Progress line while a local folder is being read (this can take a while for big folders). */
export const readingText = (found: number): string => `Reading folder… ${found} files`;

export type HomeHandlers = {
  onGithub(input: string): void;
  onLocal(result: LocalResultWithRoot): void;
  /** The Cancel button shown while a GitHub repo loads. */
  onCancel(): void;
};

export type Home = {
  setProgress(stage: ProgressStage | null): void;
  showError(code: string, message: string, resetAt?: number): void;
  clearError(): void;
  /** An extra line under the privacy line (e.g. what a local-folder link needs). */
  setNote(text: string): void;
  /** Disables the inputs while a load is running; `cancellable` also shows the Cancel button. */
  setBusy(busy: boolean, cancellable?: boolean): void;
  destroy(): void;
};

const PROGRESS_TEXT: Record<ProgressStage, string> = {
  resolve: "Resolving ref…",
  tree: "Fetching file tree…",
  build: "Laying out folders…",
};

/** Turns a worker error into the sentence shown to the user. */
export function describeError(code: string, message: string, resetAt?: number): string {
  switch (code) {
    case "not_found":
      // The scanner words a missing branch/tag/commit as "Repository or ref not found"; say so to the user.
      return /\bref\b/i.test(message)
        ? "Repository or ref not found (or the repository is private)."
        : "Repository not found or private.";
    case "rate_limited": {
      const when =
        resetAt === undefined
          ? "later"
          : // hourCycle "h23" (not hour12: false, which some browsers print as "24:05" just after midnight).
            new Date(resetAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
            });
      return `GitHub rate limit reached. Try again after ${when}, or drop a local clone of the repo.`;
    }
    case "network":
      return "Network error — check your connection.";
    case "worker_failed":
      return WORKER_FAILED_MESSAGE;
    default:
      // bad_input carries the parser's own message; unknown codes show theirs too.
      return message;
  }
}

// `showDirectoryPicker` is not in TypeScript's DOM typings, so describe the bit we use.
type PickerWindow = Window & { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> };

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

export function mountHome(root: HTMLElement, handlers: HomeHandlers): Home {
  const input = el("input", {
    type: "text",
    placeholder: "owner/repo or GitHub URL",
    autocomplete: "off",
    spellcheck: false,
    ariaLabel: "GitHub repository",
  });
  const explore = el("button", { type: "submit", className: "primary", textContent: "Explore" });
  const form = el("form", { className: "row" }, input, explore);

  const choose = el("button", { type: "button", textContent: "Choose folder" });
  // Fallback for browsers without showDirectoryPicker (Firefox, Safari).
  const fallbackInput = el("input", { type: "file", hidden: true, multiple: true });
  fallbackInput.setAttribute("webkitdirectory", "");

  const note = el("p", { className: "link-note", hidden: true });
  const progress = el("p", { className: "progress" });
  progress.setAttribute("aria-live", "polite");
  const cancel = el("button", {
    type: "button",
    className: "cancel-load",
    textContent: "Cancel",
    hidden: true,
  });
  cancel.addEventListener("click", () => handlers.onCancel());
  const contrast = mountContrastToggle("");
  const errorBox = el("p", { className: "error", hidden: true });
  errorBox.setAttribute("role", "alert");

  const panel = el(
    "section",
    { className: "home-panel" },
    el("h1", {}, "Liquador's Code Explorer"),
    el(
      "p",
      { className: "tagline" },
      "See a repository as a map of its folders. Explore it with mouse, keyboard, touch, or your hands.",
    ),
    form,
    el("div", { className: "divider" }, "or"),
    el(
      "div",
      { className: "drop-frame" },
      el("p", { className: "drop-hint" }, "Drop a folder anywhere on this page, or"),
      choose,
      fallbackInput,
      el("p", { className: "privacy" }, PRIVACY_LINE),
    ),
    note,
    progress,
    cancel,
    errorBox,
    contrast.button,
  );
  root.replaceChildren(panel);

  const clearError = (): void => {
    errorBox.hidden = true;
    errorBox.textContent = "";
  };
  const showMessage = (text: string): void => {
    errorBox.textContent = text;
    errorBox.hidden = false;
  };
  let isBusy = false;
  const setBusy = (busy: boolean, cancellable = false): void => {
    isBusy = busy;
    const hadFocus = document.activeElement === cancel;
    input.disabled = explore.disabled = choose.disabled = busy;
    cancel.hidden = !(busy && cancellable);
    // The Cancel button vanishes when the load ends; hand focus to the input instead of dropping it on <body>.
    if (hadFocus && cancel.hidden) input.focus();
    else if (!cancel.hidden) cancel.focus(); // the inputs just got disabled: keep keyboard focus somewhere useful
  };
  /** Local folder reading: lock the inputs and show a live count (the readers call back as they go). */
  const startReading = (): ((found: number) => void) => {
    setBusy(true);
    progress.textContent = readingText(0);
    return (found) => {
      progress.textContent = readingText(found);
    };
  };
  const stopReading = (): void => {
    setBusy(false);
    progress.textContent = "";
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearError();
    handlers.onGithub(input.value);
  });

  choose.addEventListener("click", () => {
    clearError();
    const picker = (window as PickerWindow).showDirectoryPicker;
    if (typeof picker !== "function") {
      fallbackInput.click();
      return;
    }
    void (async () => {
      try {
        const handle = await picker.call(window);
        // DirHandleLike mirrors the parts of FileSystemDirectoryHandle we use, so a real (typechecked)
        // handle is accepted directly (no cast needed).
        const result = await readDirectoryHandle(handle, startReading());
        handlers.onLocal({ ...result, rootName: handle.name });
      } catch (err) {
        // Closing the picker is not an error.
        if (err instanceof DOMException && err.name === "AbortError") return;
        stopReading();
        showMessage(err instanceof Error ? err.message : "Could not read that folder.");
      }
    })();
  });

  fallbackInput.addEventListener("change", () => {
    const files = Array.from(fallbackInput.files ?? []);
    fallbackInput.value = ""; // allow picking the same folder again
    if (files.length === 0) return;
    handlers.onLocal(readFileList(files));
  });

  // Whole-page drop target. dragenter/dragleave fire for every child element, so count them.
  let depth = 0;
  const onDragEnter = (e: DragEvent): void => {
    e.preventDefault();
    depth++;
    document.body.classList.add("dragging");
  };
  const onDragOver = (e: DragEvent): void => e.preventDefault(); // required for drop to fire
  const onDragLeave = (): void => {
    depth = Math.max(0, depth - 1);
    if (depth === 0) document.body.classList.remove("dragging");
  };
  const onDrop = (e: DragEvent): void => {
    e.preventDefault();
    depth = 0;
    document.body.classList.remove("dragging");
    const dt = e.dataTransfer;
    if (!dt || isBusy) return; // a load is already running
    clearError();
    const onProgress = startReading();
    void readDataTransfer(dt, onProgress).then(
      (result) => {
        if (result.entries.length === 0) {
          stopReading();
          showMessage(NOT_A_FOLDER);
        } else handlers.onLocal(result);
      },
      () => {
        stopReading();
        showMessage(NOT_A_FOLDER);
      },
    );
  };
  window.addEventListener("dragenter", onDragEnter);
  window.addEventListener("dragover", onDragOver);
  window.addEventListener("dragleave", onDragLeave);
  window.addEventListener("drop", onDrop);

  return {
    setProgress(stage) {
      progress.textContent = stage === null ? "" : PROGRESS_TEXT[stage];
    },
    showError(code, message, resetAt) {
      showMessage(describeError(code, message, resetAt));
    },
    clearError,
    setNote(text) {
      note.textContent = text;
      note.hidden = text === "";
    },
    setBusy,
    destroy() {
      contrast.dispose();
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
      document.body.classList.remove("dragging");
    },
  };
}
