import { describe, expect, test } from "vitest";
import { WorkerClient, WorkerError, type WorkerLike } from "../../src/worker/client";

/** A worker that never answers on its own; tests poke its handlers. */
function fakeWorker(): WorkerLike & { sent: unknown[] } {
  const w: WorkerLike & { sent: unknown[] } = {
    sent: [],
    postMessage(msg) {
      w.sent.push(msg);
    },
    onmessage: null,
    onerror: null,
    onmessageerror: null,
  };
  return w;
}

const failed = async (p: Promise<unknown>): Promise<WorkerError> => {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(WorkerError);
  return err as WorkerError;
};

describe("WorkerClient robustness", () => {
  test("onerror rejects every pending request with worker_failed", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    const a = client.paths();
    const b = client.generate("s");
    w.onerror?.(new Event("error") as ErrorEvent);
    expect((await failed(a)).code).toBe("worker_failed");
    expect((await failed(b)).code).toBe("worker_failed");
  });

  test("onmessageerror does the same", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    const p = client.paths();
    w.onmessageerror?.(new Event("messageerror") as MessageEvent);
    expect((await failed(p)).code).toBe("worker_failed");
  });

  test("the message tells the user to reload", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    const p = client.paths();
    w.onerror?.(new Event("error") as ErrorEvent);
    expect((await failed(p)).message).toBe(
      "Something went wrong loading the explorer. Reload the page.",
    );
  });

  test("a request made after the worker died is rejected at once", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    w.onerror?.(new Event("error") as ErrorEvent);
    expect((await failed(client.paths())).code).toBe("worker_failed");
    expect(w.sent).toEqual([]);
  });

  test("a postMessage that throws (e.g. DataCloneError) rejects that request only", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    const real = w.postMessage.bind(w);
    w.postMessage = () => {
      throw new DOMException("cannot clone", "DataCloneError");
    };
    expect((await failed(client.paths())).code).toBe("worker_failed");
    w.postMessage = real;
    const ok = client.paths();
    w.onmessage?.({ data: { id: 2, type: "ok", data: { files: [], dirs: [] } } } as MessageEvent);
    await expect(ok).resolves.toEqual({ files: [], dirs: [] });
  });

  test("normal replies still resolve", async () => {
    const w = fakeWorker();
    const client = new WorkerClient(w);
    const p = client.paths();
    w.onmessage?.({
      data: { id: 1, type: "ok", data: { files: ["a"], dirs: [] } },
    } as MessageEvent);
    await expect(p).resolves.toEqual({ files: ["a"], dirs: [] });
  });
});
