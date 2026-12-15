import { describe, expect, test } from "vitest";
import { TrackerClient, type TrackerWorkerLike } from "../../src/hands/trackerClient";
import type { TrackerReq, TrackerRes } from "../../src/hands/protocol";

class FakeWorker implements TrackerWorkerLike {
  sent: { msg: TrackerReq; transfer: unknown[] }[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  terminated = false;
  postMessage(msg: unknown, transfer: Transferable[] = []): void {
    this.sent.push({ msg: msg as TrackerReq, transfer });
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(res: TrackerRes): void {
    this.onmessage?.({ data: res } as MessageEvent);
  }
}

const bitmap = () => {
  const b = { closed: false, close: () => (b.closed = true) };
  return b;
};

describe("TrackerClient", () => {
  test("init asks for the GPU and resolves with the delegate the worker used", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("http://x/");
    expect(w.sent[0]?.msg).toEqual({ type: "init", baseUrl: "http://x/", delegate: "GPU" });
    w.reply({ type: "ready", delegate: "GPU" });
    await expect(p).resolves.toBe("GPU");
  });

  test("a failed GPU init retries once on the CPU", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "error", message: "no webgl" });
    expect(w.sent[1]?.msg).toEqual({ type: "init", baseUrl: "/", delegate: "CPU" });
    w.reply({ type: "ready", delegate: "CPU" });
    await expect(p).resolves.toBe("CPU");
  });

  test("init fails when the CPU also fails", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "error", message: "a" });
    w.reply({ type: "error", message: "model missing" });
    await expect(p).rejects.toThrow("model missing");
  });

  test("one frame in flight: later frames are dropped and closed", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "ready", delegate: "CPU" });
    await p;
    const a = bitmap();
    const b = bitmap();
    expect(c.canTake()).toBe(true);
    expect(c.offer(10, a as never)).toBe(true);
    expect(c.canTake()).toBe(false);
    expect(c.offer(20, b as never)).toBe(false);
    expect(b.closed).toBe(true);
    expect(a.closed).toBe(false); // the worker closes it
    const frameMsg = w.sent.at(-1);
    expect(frameMsg?.msg.type).toBe("frame");
    expect(frameMsg?.transfer).toEqual([a]);
  });

  test("after a result the next frame is sent, and the result reaches the listener", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "ready", delegate: "CPU" });
    await p;
    const got: number[] = [];
    c.onResult((f, ms) => got.push(f.t, ms));
    c.offer(10, bitmap() as never);
    w.reply({ type: "result", frame: { t: 10, hands: [] }, inferMs: 7 });
    expect(got).toEqual([10, 7]);
    expect(c.offer(20, bitmap() as never)).toBe(true);
  });

  test("frames offered before init finishes are dropped", () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    void c.init("/");
    const a = bitmap();
    expect(c.offer(1, a as never)).toBe(false);
    expect(a.closed).toBe(true);
  });

  test("a runtime error after init is reported and frees the in-flight slot", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "ready", delegate: "CPU" });
    await p;
    const errors: string[] = [];
    c.onError((m) => errors.push(m));
    c.offer(1, bitmap() as never);
    w.reply({ type: "error", message: "boom" });
    expect(errors).toEqual(["boom"]);
    expect(c.offer(2, bitmap() as never)).toBe(true);
  });

  test("close terminates the worker and drops later frames", async () => {
    const w = new FakeWorker();
    const c = new TrackerClient(w);
    const p = c.init("/");
    w.reply({ type: "ready", delegate: "CPU" });
    await p;
    c.close();
    expect(w.terminated).toBe(true);
    const a = bitmap();
    expect(c.offer(1, a as never)).toBe(false);
    expect(a.closed).toBe(true);
  });
});
