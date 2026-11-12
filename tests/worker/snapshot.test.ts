import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { generate } from "../../src/generator/generate";
import type { FileTree } from "../../src/core/types";
import { createState, handle, type Ctx } from "../../src/worker/handler";
import type { FileChamberData, Req, Res, SnapshotSourceData } from "../../src/worker/protocol";
import { buildSnapshotData, parseSnapshotData, type Snapshot } from "../../src/ui/snapshot";
import { fixtureEntries } from "../helpers/fixture";

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "sample-repo");
const SHA = "0123456789abcdef0123456789abcdef01234567";

function makeCtx(
  fetchFn: typeof fetch = (async () => new Response("", { status: 404 })) as typeof fetch,
) {
  const posted: Res[] = [];
  const ctx: Ctx = { state: createState(), post: (r) => posted.push(r), fetchFn };
  return { ctx, posted };
}

// Omit<> spread over each request type, so every variant keeps its own fields.
type Body = Req extends infer R ? (R extends Req ? Omit<R, "id"> : never) : never;
let nextId = 1;
/** Sends a request and returns the `data` of its ok reply (throws on an error reply). */
async function ask<T>(ctx: Ctx, posted: Res[], req: Body): Promise<T> {
  const before = posted.length;
  await handle({ id: nextId++, ...req } as Req, ctx);
  const final = posted
    .slice(before)
    .filter((r) => r.type === "ok" || r.type === "error")
    .at(-1);
  if (!final || final.type !== "ok") throw new Error(JSON.stringify(final));
  return final.data as T;
}

async function loadFixture(ctx: Ctx, posted: Res[], extra: [string, File][] = []): Promise<void> {
  const entries = fixtureEntries();
  const files: [string, File][] = entries
    .filter((e) => e.kind === "file")
    .map((e) => [
      e.path,
      new File([readFileSync(join(FIXTURE_ROOT, e.path))], e.path.split("/").pop() ?? e.path),
    ]);
  await ask(ctx, posted, {
    type: "loadLocal",
    entries,
    files: [...files, ...extra],
    rootName: "sample-repo",
  });
}

const names = (texts: Record<string, string> | null): string[] => Object.keys(texts ?? {}).sort();

describe("exportSnapshot", () => {
  test("without opt-in there are no texts", async () => {
    const { ctx, posted } = makeCtx();
    await loadFixture(ctx, posted);
    const data = await ask<SnapshotSourceData>(ctx, posted, {
      type: "exportSnapshot",
      includeText: false,
    });
    expect(data.texts).toBeNull();
    expect(data.capped).toBe(false);
    expect(data.tree.source).toEqual({ kind: "local", name: "sample-repo" });
    expect(data.tree.nodes.length).toBeGreaterThan(10);
  });

  test("local opt-in includes text files, but not binaries or labyrinth contents", async () => {
    const { ctx, posted } = makeCtx();
    await loadFixture(ctx, posted);
    const data = await ask<SnapshotSourceData>(ctx, posted, {
      type: "exportSnapshot",
      includeText: true,
    });
    const included = names(data.texts);
    expect(included).toContain("README.md");
    expect(included).toContain("src/util/strings.ts");
    expect(included).not.toContain("assets/logo.png");
    expect(included.some((p) => p.startsWith("node_modules/"))).toBe(false);
    expect(data.texts?.["README.md"]).toBe(readFileSync(join(FIXTURE_ROOT, "README.md"), "utf8"));
  });

  test("the total-size cap stops the reading and says so", async () => {
    const { ctx, posted } = makeCtx();
    await loadFixture(ctx, posted);
    const data = await ask<SnapshotSourceData>(ctx, posted, {
      type: "exportSnapshot",
      includeText: true,
      maxBytes: 100,
    });
    expect(data.capped).toBe(true);
    const total = names(data.texts).reduce(
      (n, p) => n + (data.tree.nodes.find((x) => x.path === p)?.size ?? 0),
      0,
    );
    expect(total).toBeLessThanOrEqual(100);
    expect(names(data.texts).length).toBeGreaterThan(0);
  });

  test("files over 2 MB are left out", async () => {
    const { ctx, posted } = makeCtx();
    const big = new File(["x".repeat(2 * 1024 * 1024 + 1)], "big.txt");
    const entries = [{ path: "big.txt", kind: "file" as const, size: big.size }];
    await ask(ctx, posted, {
      type: "loadLocal",
      entries,
      files: [["big.txt", big]],
      rootName: "r",
    });
    const data = await ask<SnapshotSourceData>(ctx, posted, {
      type: "exportSnapshot",
      includeText: true,
    });
    expect(names(data.texts)).toEqual([]);
  });

  test("GitHub opt-in includes only files already fetched this session", async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/git/trees/")) {
        const tree = {
          sha: SHA,
          truncated: false,
          tree: [
            { path: "a.ts", type: "blob", size: 3 },
            { path: "b.ts", type: "blob", size: 3 },
          ],
        };
        return new Response(JSON.stringify(tree), {
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("raw.githubusercontent.com")) return new Response("aaa");
      return new Response(SHA);
    }) as unknown as typeof fetch;
    const { ctx, posted } = makeCtx(fetchFn);
    await ask(ctx, posted, { type: "loadGithub", input: `o/r@${SHA}` });
    await ask(ctx, posted, { type: "generate", seed: "s" });
    await ask(ctx, posted, { type: "fileChamber", path: "a.ts" }); // only a.ts is fetched
    const data = await ask<SnapshotSourceData>(ctx, posted, {
      type: "exportSnapshot",
      includeText: true,
    });
    expect(data.texts).toEqual({ "a.ts": "aaa" });
  });

  test("before any load -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    await handle({ id: 99, type: "exportSnapshot", includeText: false }, ctx);
    expect(posted.at(-1)).toMatchObject({ type: "error", code: "no_source" });
  });
});

/** Builds a Snapshot the way the app does: JSON out, parsed back. */
function snapshotOf(
  tree: FileTree,
  texts: Record<string, string> | null,
  scan: Snapshot["scan"] = {},
): Snapshot {
  const r = parseSnapshotData(
    buildSnapshotData({ tree, seed: "snap-1", options: { maxRooms: 50 }, scan, fog: false, texts }),
  );
  if ("error" in r) throw new Error(r.error);
  return r;
}

describe("loadSnapshot (offline)", () => {
  async function exported(includeText: boolean): Promise<{ data: SnapshotSourceData }> {
    const { ctx, posted } = makeCtx();
    await loadFixture(ctx, posted);
    await ask(ctx, posted, { type: "scan", maxFiles: Infinity, maxBytes: Infinity });
    return {
      data: await ask<SnapshotSourceData>(ctx, posted, { type: "exportSnapshot", includeText }),
    };
  }

  test("generates the same dungeon as the exporting session", async () => {
    const { data } = await exported(false);
    const snap = snapshotOf(data.tree, null, data.scan);
    const { ctx, posted } = makeCtx();
    const summary = await ask<{ fileCount: number }>(ctx, posted, {
      type: "loadSnapshot",
      data: snap,
    });
    expect(summary.fileCount).toBeGreaterThan(10);
    const dungeon = await ask(ctx, posted, {
      type: "generate",
      seed: snap.seed,
      options: snap.options,
    });
    expect(JSON.stringify(dungeon)).toBe(
      JSON.stringify(generate(data.tree, "snap-1", { maxRooms: 50 })),
    );
  });

  test("a file chamber without embedded text says the contents are missing and has no chests", async () => {
    const { data } = await exported(false);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, { type: "loadSnapshot", data: snapshotOf(data.tree, null, data.scan) });
    await ask(ctx, posted, { type: "generate", seed: "snap-1" });
    const ch = await ask<FileChamberData>(ctx, posted, {
      type: "fileChamber",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBe(true);
    expect(ch.text).toBe("");
    expect(ch.chamber.chests).toEqual([]);
    // The scan numbers travelled with the snapshot: traps still match the TODOs.
    expect(ch.scan.todos.length).toBeGreaterThan(0);
    expect(ch.chamber.traps).toHaveLength(ch.scan.todos.length);
  });

  test("with embedded text the chamber is the full one", async () => {
    const { data } = await exported(true);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, {
      type: "loadSnapshot",
      data: snapshotOf(data.tree, data.texts, data.scan),
    });
    await ask(ctx, posted, { type: "generate", seed: "snap-1" });
    const ch = await ask<FileChamberData>(ctx, posted, {
      type: "fileChamber",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBeUndefined();
    expect(ch.text).toContain("export");
    expect(ch.chamber.chests.length).toBeGreaterThan(0);
  });

  test("a binary file is still reported as binary", async () => {
    const { data } = await exported(true);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, {
      type: "loadSnapshot",
      data: snapshotOf(data.tree, data.texts, data.scan),
    });
    await ask(ctx, posted, { type: "generate", seed: "snap-1" });
    const ch = await ask<FileChamberData>(ctx, posted, {
      type: "fileChamber",
      path: "assets/logo.png",
    });
    expect(ch.binary).toBe(true);
  });

  test("a GitHub snapshot never touches the network, not even for scans or file chambers", async () => {
    const gh: FileTree = {
      source: { kind: "github", owner: "o", repo: "r", sha: SHA },
      nodes: [
        { path: "a.ts", type: "file", size: 3, ext: "ts" },
        { path: "src", type: "dir", size: 0, ext: "" },
        { path: "src/b.ts", type: "file", size: 3, ext: "ts" },
      ],
      truncated: false,
    };
    const fetchFn = vi.fn() as unknown as typeof fetch;
    const { ctx, posted } = makeCtx(fetchFn);
    await ask(ctx, posted, {
      type: "loadSnapshot",
      data: snapshotOf(gh, { "a.ts": "export const a = 1;\n" }),
    });
    await ask(ctx, posted, { type: "generate", seed: "snap-1" });
    const withText = await ask<FileChamberData>(ctx, posted, { type: "fileChamber", path: "a.ts" });
    expect(withText.text).toBe("export const a = 1;\n");
    const without = await ask<FileChamberData>(ctx, posted, {
      type: "fileChamber",
      path: "src/b.ts",
    });
    expect(without.unavailable).toBe(true);
    const plan = await ask<{ count: number }>(ctx, posted, {
      type: "scanPlan",
      maxFiles: 300,
      maxBytes: 1e9,
    });
    expect(plan.count).toBe(0);
    const summary = await ask(ctx, posted, { type: "scan", maxFiles: 300, maxBytes: 1e9 });
    expect(summary).toEqual({ scanned: 0, skipped: 0, failed: 0 });
    await ask(ctx, posted, { type: "features", now: 0 });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("loading a normal source afterwards leaves offline mode", async () => {
    const { data } = await exported(false);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, { type: "loadSnapshot", data: snapshotOf(data.tree, null, data.scan) });
    await loadFixture(ctx, posted);
    await ask(ctx, posted, { type: "generate", seed: "s" });
    const ch = await ask<FileChamberData>(ctx, posted, {
      type: "fileChamber",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBeUndefined();
    expect(ch.text).toContain("export");
  });
});
