import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { REFRESH_MS, ScanFlow, type ScanClient } from "../../src/ui/scanFlow";
import {
  doneText,
  offerText,
  runningText,
  type ScanStatus,
  type ScanUi,
} from "../../src/ui/scanUi";
import { WorkerError } from "../../src/worker/client";
import type { FeaturesData, ScanSummary } from "../../src/worker/protocol";

const SIGNALS: FeaturesData = { features: { "a.ts": [{ kind: "trap", count: 1 }] }, notes: [] };

/** A scan client whose scan settles when the test says so. */
function fakeClient(plan = { count: 3, bytes: 3000 }) {
  let settle!: { ok(s: ScanSummary): void; fail(e: Error): void };
  const calls = { startScan: [] as unknown[][], features: 0, cancelled: 0 };
  const client: ScanClient = {
    scanPlan: async () => plan,
    startScan: (...args: unknown[]) => {
      calls.startScan.push(args);
      const promise = new Promise<ScanSummary>((ok, fail) => (settle = { ok, fail }));
      return { promise, cancel: () => calls.cancelled++ };
    },
    features: async () => {
      calls.features++;
      return SIGNALS;
    },
  } as ScanClient;
  return { client, calls, settle: () => settle };
}

function fakeUi() {
  const seen: ScanStatus[] = [];
  const ui: ScanUi = { render: (s) => seen.push(s), destroy: () => {} };
  return { ui, seen, last: () => seen[seen.length - 1] };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("ScanFlow", () => {
  test("local: starts by itself with no limits, shows progress, ends with the TODO count", async () => {
    const { client, calls, settle } = fakeClient();
    const signals: FeaturesData[] = [];
    const flow = new ScanFlow({
      client,
      kind: "local",
      labyrinthNames: undefined,
      onSignals: (s) => signals.push(s),
    });
    const { ui, last } = fakeUi();
    const said: string[] = [];
    flow.attach(ui, (t) => said.push(t));

    await flow.begin();
    expect(calls.startScan).toEqual([[Infinity, Infinity, undefined]]);
    expect(last()).toEqual({ kind: "running", done: 0, total: 3 });

    flow.onProgress(2, 3);
    expect(last()).toEqual({ kind: "running", done: 2, total: 3 });
    flow.onUpdate({
      "a.ts": {
        lines: 5,
        todos: [
          { line: 1, tag: "TODO" },
          { line: 4, tag: "FIXME" },
        ],
      },
    });
    flow.onUpdate({ "b.ts": { lines: 1, todos: [{ line: 1, tag: "HACK" }] } });

    // Two updates inside one window cause one refresh.
    await vi.advanceTimersByTimeAsync(REFRESH_MS);
    expect(calls.features).toBe(1);
    expect(signals).toEqual([SIGNALS]);

    settle().ok({ scanned: 3, skipped: 0, failed: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual({ kind: "done", todos: 3, skipped: 0 });
    expect(said).toContain(doneText(3));
    expect(calls.features).toBe(2); // a final refresh at the end
  });

  test("done text adds skipped files: read-time skips + binary + failed (spec 10)", async () => {
    const { client, settle } = fakeClient();
    const flow = new ScanFlow({
      client,
      kind: "local",
      labyrinthNames: undefined,
      onSignals: () => {},
      readSkipped: 2,
    });
    const { ui, last } = fakeUi();
    const said: string[] = [];
    flow.attach(ui, (t) => said.push(t));
    await flow.begin();
    settle().ok({ scanned: 3, skipped: 4, failed: 1 });
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual({ kind: "done", todos: 0, skipped: 7 });
    expect(said).toContain("Scan complete — 0 TODOs found · 7 skipped (binary/unreadable)");
  });

  test("GitHub: offers first, and the limits only apply after the user says Scan", async () => {
    const { client, calls } = fakeClient({ count: 120, bytes: 5_000_000 });
    const flow = new ScanFlow({
      client,
      kind: "github",
      labyrinthNames: ["dist"],
      onSignals: () => {},
    });
    const { ui, last } = fakeUi();
    flow.attach(ui, () => {});

    await flow.begin();
    expect(last()).toEqual({ kind: "offer", count: 120, bytes: 5_000_000 });
    expect(calls.startScan).toHaveLength(0); // nothing is downloaded before consent

    flow.handlers.onScan();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.startScan).toEqual([[300, 20 * 1024 * 1024, ["dist"]]]);
    expect(last()).toEqual({ kind: "running", done: 0, total: 120 });

    // A second click does not start a second scan.
    flow.handlers.onScan();
    expect(calls.startScan).toHaveLength(1);
  });

  test("GitHub: Not now dismisses the offer without scanning", async () => {
    const { client, calls } = fakeClient();
    const flow = new ScanFlow({
      client,
      kind: "github",
      labyrinthNames: undefined,
      onSignals: () => {},
    });
    const { ui, last } = fakeUi();
    flow.attach(ui, () => {});
    await flow.begin();
    flow.handlers.onDismiss();
    expect(last()).toEqual({ kind: "idle" });
    expect(calls.startScan).toHaveLength(0);
  });

  test("a rate limit shows the worker's message and keeps what was found", async () => {
    const { client, settle } = fakeClient();
    const flow = new ScanFlow({
      client,
      kind: "github",
      labyrinthNames: undefined,
      onSignals: () => {},
    });
    const { ui, last } = fakeUi();
    flow.attach(ui, () => {});
    await flow.begin();
    flow.handlers.onScan();
    await vi.advanceTimersByTimeAsync(0);
    settle().fail(
      new WorkerError("rate_limited", "GitHub content limit reached — scanned 40 of 120 files."),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toEqual({
      kind: "stopped",
      message: "GitHub content limit reached — scanned 40 of 120 files.",
    });
  });

  test("Cancel reaches the worker and the chip says so", async () => {
    const { client, calls, settle } = fakeClient();
    const flow = new ScanFlow({
      client,
      kind: "local",
      labyrinthNames: undefined,
      onSignals: () => {},
    });
    const { ui, last } = fakeUi();
    flow.attach(ui, () => {});
    await flow.begin();
    flow.handlers.onCancel();
    expect(calls.cancelled).toBe(1);
    settle().fail(new WorkerError("cancelled", "Cancelled"));
    await vi.advanceTimersByTimeAsync(0);
    expect(last()).toMatchObject({
      kind: "stopped",
      message: expect.stringContaining("Scan cancelled"),
    });
  });

  test("an empty plan finishes at once; dispose cancels a running scan and silences later refreshes", async () => {
    const empty = fakeClient({ count: 0, bytes: 0 });
    const flowA = new ScanFlow({
      client: empty.client,
      kind: "local",
      labyrinthNames: undefined,
      onSignals: () => {},
    });
    const a = fakeUi();
    flowA.attach(a.ui, () => {});
    await flowA.begin();
    expect(a.last()).toEqual({ kind: "done", todos: 0, skipped: 0 });
    expect(empty.calls.startScan).toHaveLength(0);

    const { client, calls } = fakeClient();
    const signals: FeaturesData[] = [];
    const flow = new ScanFlow({
      client,
      kind: "local",
      labyrinthNames: undefined,
      onSignals: (s) => signals.push(s),
    });
    await flow.begin();
    flow.onUpdate({ "a.ts": { lines: 1, todos: [] } });
    flow.dispose();
    expect(calls.cancelled).toBe(1);
    await vi.advanceTimersByTimeAsync(REFRESH_MS * 2);
    expect(signals).toEqual([]);
  });
});

describe("scan texts", () => {
  test("wording of the offer, progress and completion", () => {
    expect(offerText(300, 4 * 1024 * 1024)).toBe(
      "Scan up to 300 files (~4.0 MB) for TODOs? This downloads file contents from GitHub.",
    );
    expect(runningText(120, 480)).toBe("Scanning 120/480 files…");
    expect(doneText(1)).toBe("Scan complete — 1 TODO found");
    expect(doneText(7)).toBe("Scan complete — 7 TODOs found");
    expect(doneText(7, 0)).toBe("Scan complete — 7 TODOs found"); // nothing skipped: no suffix
    expect(doneText(1, 3)).toBe("Scan complete — 1 TODO found · 3 skipped (binary/unreadable)");
  });
});
