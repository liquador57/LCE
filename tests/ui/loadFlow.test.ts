import { describe, expect, test } from "vitest";
import { loadExplorer, type LoadClient, type LoadRequest } from "../../src/ui/loadFlow";
import { WorkerError } from "../../src/worker/client";

const req: LoadRequest = { source: { kind: "github", input: "o/r" }, collapsedNames: undefined };

/** A fake whose steps are recorded; `onStep` runs when a step finishes (tests click Cancel there). */
function fake(onStep: (name: string) => void = () => {}) {
  const calls: string[] = [];
  const client = {
    load: async () => {
      calls.push("load");
      onStep("load");
      return { source: { kind: "github", owner: "o", repo: "r", sha: "x" } };
    },
    layout: async () => {
      calls.push("layout");
      onStep("layout");
      return { cards: [] };
    },
  } as unknown as LoadClient;
  return { client, calls };
}

describe("loadExplorer", () => {
  test("loads, then lays out, when nobody cancels", async () => {
    const { client, calls } = fake();
    const out = await loadExplorer(client, req, () => false);
    expect(calls).toEqual(["load", "layout"]);
    expect(out.layout).toEqual({ cards: [] });
  });

  test("Cancel during the layout step still lands on an idle home screen", async () => {
    let cancelled = false;
    const { client, calls } = fake((name) => {
      if (name === "layout") cancelled = true;
    });
    const err = await loadExplorer(client, req, () => cancelled).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkerError);
    expect((err as WorkerError).code).toBe("cancelled");
    expect(calls).toEqual(["load", "layout"]);
  });

  test("Cancel right after the load stops before the layout", async () => {
    let cancelled = false;
    const { client, calls } = fake((name) => {
      if (name === "load") cancelled = true;
    });
    await expect(loadExplorer(client, req, () => cancelled)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(calls).toEqual(["load"]);
  });
});
