// The content-scan controls: a small status chip in the top bar ("Scanning 120/480 files…" with Cancel)
// and, for GitHub repos, a dismissible banner asking before any file is downloaded.
// Pure DOM driven by one value, the ScanStatus; scanFlow.ts decides which status is current.

import { formatSize } from "../core/format";

export type ScanStatus =
  | { kind: "idle" }
  /** GitHub: waiting for the user to approve downloading `count` files (`bytes` in total). */
  | { kind: "offer"; count: number; bytes: number }
  | { kind: "running"; done: number; total: number }
  /** `skipped`: files not scanned (binary, unreadable, or not readable when the folder was picked). */
  | { kind: "done"; todos: number; skipped: number }
  /** Ended early: cancelled, rate limited or failed. `message` is shown as is. */
  | { kind: "stopped"; message: string };

export const offerText = (count: number, bytes: number): string =>
  `Scan up to ${count} files (~${formatSize(bytes)}) for TODOs? This downloads file contents from GitHub.`;

export const runningText = (done: number, total: number): string =>
  `Scanning ${done}/${total} files…`;

export const doneText = (todos: number, skipped = 0): string =>
  `Scan complete — ${todos} ${todos === 1 ? "TODO" : "TODOs"} found` +
  (skipped > 0 ? ` · ${skipped} skipped (binary/unreadable)` : "");

export type ScanUiHandlers = { onScan(): void; onDismiss(): void; onCancel(): void };

export type ScanUi = {
  render(status: ScanStatus): void;
  destroy(): void;
};

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className: string, text: string, onClick: () => void): HTMLButtonElement {
  const b = el("button", className, text);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
}

/** Adds the chip to the front of `toolbar` and the banner to `layer`; both stay hidden until a status needs them. */
export function mountScanUi(
  toolbar: HTMLElement,
  layer: HTMLElement,
  handlers: ScanUiHandlers,
): ScanUi {
  const chip = el("div", "scan-chip");
  chip.hidden = true;
  const chipText = el("span", "scan-chip-text");
  const cancel = button("scan-cancel", "Cancel", handlers.onCancel);
  chip.append(chipText, cancel);
  toolbar.prepend(chip);

  const banner = el("section", "scan-banner");
  banner.setAttribute("aria-label", "Scan for TODOs");
  banner.hidden = true;
  const bannerText = el("span", "scan-banner-text");
  banner.append(
    bannerText,
    button("scan-yes", "Scan", handlers.onScan),
    button("scan-no", "Not now", handlers.onDismiss),
  );
  layer.append(banner);

  return {
    render(status) {
      banner.hidden = status.kind !== "offer";
      chip.hidden =
        status.kind !== "running" && status.kind !== "done" && status.kind !== "stopped";
      cancel.hidden = status.kind !== "running";
      if (status.kind === "offer") bannerText.textContent = offerText(status.count, status.bytes);
      else if (status.kind === "running")
        chipText.textContent = runningText(status.done, status.total);
      else if (status.kind === "done")
        chipText.textContent = doneText(status.todos, status.skipped);
      else if (status.kind === "stopped") chipText.textContent = status.message;
    },
    destroy() {
      chip.remove();
      banner.remove();
    },
  };
}
