import { describe, expect, test } from "vitest";
import { loadDungeon, type LoadClient, type LoadRequest } from "../../src/ui/loadFlow";
import { WorkerError } from "../../src/worker/client";

const req: LoadRequest = {
  source: { kind: "github", input: "o/r" },
  seed: "s",
  options: {},
  labyrinthNames: undefined,
  now: 0,
};

/** A fake whose steps are recorded; `onStep` runs when a step finishes (tests click Cancel there). */
function fake(onStep: (name: string) => void = () => {}) {
  const calls: string[] = [];
  const client = {
    load: async () => {
      calls.push("load");
      onStep("load");
      return { source: { kind: "github", owner: "o", repo: "r", sha: "x" } };
    },
    generate: async () => {
      calls.push("generate");
      onStep("generate");
      return { rooms: [] };
    },
    features: async () => {
      calls.push("features");
      onStep("features");
      return { features: {}, notes: [] };
    },
  } as unknown as LoadClient;
  return { client, calls };
}

describe("loadDungeon", () => {
  test("runs load, generate and features in order when nobody cancels", async () => {
    const { client, calls } = fake();
    const out = await loadDungeon(client, req, () => false);
    expect(calls).toEqual(["load", "generate", "features"]);
    expect(out.signals).toEqual({ features: {}, notes: [] });
  });

  test("Cancel during the build stage (after load resolved) stops before features", async () => {
    let cancelled = false;
    const { client, calls } = fake((name) => {
      if (name === "generate") cancelled = true; // the user clicks Cancel while "Building dungeon…" runs
    });
    const err = await loadDungeon(client, req, () => cancelled).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WorkerError);
    expect((err as WorkerError).code).toBe("cancelled");
    expect(calls).toEqual(["load", "generate"]);
  });

  test("Cancel right after the load stops before generate", async () => {
    let cancelled = false;
    const { client, calls } = fake((name) => {
      if (name === "load") cancelled = true;
    });
    await expect(loadDungeon(client, req, () => cancelled)).rejects.toMatchObject({
      code: "cancelled",
    });
    expect(calls).toEqual(["load"]);
  });

  test("a failing features call still opens the map", async () => {
    const { client } = fake();
    client.features = () => Promise.reject(new Error("boom"));
    const out = await loadDungeon(client, req, () => false);
    expect(out.signals).toEqual({ features: {}, notes: [] });
  });
});
