import { describe, expect, test } from "vitest";
import { LoadGate } from "../../src/ui/loadGate";

/** A promise we can settle by hand. */
function deferred() {
  let done!: () => void;
  const promise = new Promise<void>((r) => (done = r));
  return { promise, done };
}

describe("LoadGate", () => {
  test("two overlapping loads: only the first runs, state stays consistent", async () => {
    const gate = new LoadGate();
    const levels: string[] = []; // stands in for the pushed level stack
    const slow = deferred();
    const first = gate.run(async () => {
      await slow.promise;
      levels.push("room");
    });
    expect(gate.busy).toBe(true);
    const second = await gate.run(async () => {
      levels.push("file"); // must never run
    });
    expect(second).toBe(false);
    expect(gate.busy).toBe(true); // the rejected attempt did not release the gate
    slow.done();
    expect(await first).toBe(true);
    expect(levels).toEqual(["room"]);
    expect(gate.busy).toBe(false);
  });

  test("a failing load releases the gate and rethrows", async () => {
    const gate = new LoadGate();
    await expect(gate.run(() => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(gate.busy).toBe(false);
    expect(await gate.run(async () => undefined)).toBe(true);
  });
});
