// Runs a content scan for the repo on screen and keeps the UI in step with it (spec 6.1).
// Local folders scan automatically; GitHub repos first ask, because every file is a download.
// While the scan runs, the signals (traps, bosses...) are re-requested at most twice a second and handed
// to `onSignals`. The map's layout is never touched: only glyphs and details change.

import { GITHUB_SCAN_LIMITS, type ScanResults } from "../scanner/contentScan";
import type { WorkerClient } from "../worker/client";
import { WorkerError } from "../worker/client";
import type { FeaturesData, ScanSummary } from "../worker/protocol";
import type { ScanUi, ScanUiHandlers, ScanStatus } from "./scanUi";
import { doneText } from "./scanUi";

/** The slice of WorkerClient the flow uses (lets tests pass a fake). */
export type ScanClient = Pick<WorkerClient, "scanPlan" | "startScan" | "features">;

export type ScanFlowOptions = {
  client: ScanClient;
  kind: "local" | "github";
  /** The labyrinth list the dungeon was generated with (undefined = default). */
  labyrinthNames: readonly string[] | undefined;
  /** Fresh signals after new scan results arrived. */
  onSignals(signals: FeaturesData): void;
  /** Local folders: entries the picker could not read (counted into the "skipped" total). Default 0. */
  readSkipped?: number;
};

/** At most one signals refresh per this many milliseconds while results stream in. */
export const REFRESH_MS = 500;

export class ScanFlow {
  private status: ScanStatus = { kind: "idle" };
  private ui: ScanUi | null = null;
  private say: (text: string) => void = () => {};
  private run: { cancel(): void } | null = null;
  private todos = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  /** Hand these to mountScanUi. */
  readonly handlers: ScanUiHandlers = {
    onScan: () => this.start(),
    onDismiss: () => this.setStatus({ kind: "idle" }),
    onCancel: () => this.run?.cancel(),
  };

  constructor(private readonly opts: ScanFlowOptions) {}

  /** Shows the current status in a (new) explorer's controls, e.g. after a reroll rebuilt the page. */
  attach(ui: ScanUi, say: (text: string) => void): void {
    this.ui?.destroy();
    this.ui = ui;
    this.say = say;
    ui.render(this.status);
  }

  /** Local folders: scan everything now. GitHub: offer the bounded scan and wait for "Scan". */
  async begin(): Promise<void> {
    try {
      const limits = this.limits();
      const plan = await this.opts.client.scanPlan(
        limits.maxFiles,
        limits.maxBytes,
        this.opts.labyrinthNames,
      );
      if (this.disposed) return;
      if (this.opts.kind === "local") this.start(plan.count);
      else if (plan.count > 0)
        this.setStatus({ kind: "offer", count: plan.count, bytes: plan.bytes });
    } catch {
      // The scan is an extra: if even the plan fails, the map simply stays without trap counts.
    }
  }

  /** The worker's progress for the running scan. */
  onProgress(done: number, total: number): void {
    if (this.status.kind === "running") this.setStatus({ kind: "running", done, total });
  }

  /** A batch of results arrived: tally its TODOs and schedule a signals refresh. */
  onUpdate(results: ScanResults): void {
    for (const scan of Object.values(results)) this.todos += scan.todos.length;
    if (this.timer === null && !this.disposed)
      this.timer = setTimeout(() => void this.refresh(), REFRESH_MS);
  }

  /** Cancels a running scan and stops reacting to anything (a new source or page replaced this one). */
  dispose(): void {
    this.disposed = true;
    this.run?.cancel();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.ui?.destroy();
    this.ui = null;
  }

  private limits(): { maxFiles: number; maxBytes: number } {
    return this.opts.kind === "local"
      ? { maxFiles: Infinity, maxBytes: Infinity }
      : GITHUB_SCAN_LIMITS;
  }

  /** Starts the scan and returns at once; `finish` reports how it ended. */
  private start(total = 0): void {
    if (this.run || this.disposed) return; // never two scans at once
    const status = this.status;
    // From the GitHub banner the total is the number the user approved.
    const expected = status.kind === "offer" ? status.count : total;
    if (expected === 0) {
      this.setStatus({ kind: "done", todos: 0, skipped: this.opts.readSkipped ?? 0 });
      return;
    }
    this.todos = 0;
    this.setStatus({ kind: "running", done: 0, total: expected });
    const limits = this.limits();
    const scan = this.opts.client.startScan(
      limits.maxFiles,
      limits.maxBytes,
      this.opts.labyrinthNames,
    );
    this.run = scan;
    void this.finish(scan.promise);
  }

  private async finish(scan: Promise<ScanSummary>): Promise<void> {
    try {
      const summary = await scan;
      // Skipped = unreadable at pick time + binary files + files that failed to download or read.
      const skipped = (this.opts.readSkipped ?? 0) + summary.skipped + summary.failed;
      this.setStatus({ kind: "done", todos: this.todos, skipped }, true);
    } catch (e) {
      const code = e instanceof WorkerError ? e.code : "internal";
      const message = e instanceof Error ? e.message : String(e);
      const text =
        code === "cancelled"
          ? `Scan cancelled — ${this.todos} ${this.todos === 1 ? "TODO" : "TODOs"} found so far`
          : code === "rate_limited"
            ? message
            : `Scan failed: ${message}`;
      this.setStatus({ kind: "stopped", message: text }, true);
    } finally {
      this.run = null;
    }
    await this.refresh(); // whatever the ending, show everything that was found
  }

  private setStatus(status: ScanStatus, announce = false): void {
    this.status = status;
    this.ui?.render(status);
    if (announce)
      this.say(
        status.kind === "done"
          ? doneText(status.todos, status.skipped)
          : status.kind === "stopped"
            ? status.message
            : "",
      );
  }

  private async refresh(): Promise<void> {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.disposed) return;
    try {
      const signals = await this.opts.client.features(Date.now(), this.opts.labyrinthNames);
      if (!this.disposed) this.opts.onSignals(signals);
    } catch {
      // Signals are decoration; the next batch tries again.
    }
  }
}
