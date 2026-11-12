import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import { TEXT_CACHE_LIMIT, createState, handle, type Ctx } from "../../src/worker/handler";
import type { Req, Res } from "../../src/worker/protocol";
import { fixtureEntries } from "../helpers/fixture";
import commitJson from "../fixtures/github/commit.json";
import repoJson from "../fixtures/github/repo.json";
import treeJson from "../fixtures/github/tree.json";

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "sample-repo");
const SHA = commitJson.sha;

/** A context that records every posted reply. */
function makeCtx(
  fetchFn: typeof fetch = (async () => new Response("", { status: 404 })) as typeof fetch,
) {
  const posted: Res[] = [];
  const ctx: Ctx = { state: createState(), post: (r) => posted.push(r), fetchFn };
  return { ctx, posted };
}

/** Sends a request and returns its final (ok/error) reply. */
async function send(ctx: Ctx, posted: Res[], req: Req): Promise<Res> {
  const before = posted.length;
  await handle(req, ctx);
  const final = posted
    .slice(before)
    .filter((r) => r.type === "ok" || r.type === "error")
    .at(-1);
  if (!final) throw new Error("no final reply");
  return final;
}

/** The fixture folder as the pieces of a `loadLocal` request. */
function localRequest(id: number): Req {
  const entries = fixtureEntries();
  const files: [string, File][] = entries
    .filter((e) => e.kind === "file")
    .map((e) => [
      e.path,
      new File([readFileSync(join(FIXTURE_ROOT, e.path))], e.path.split("/").pop() ?? e.path),
    ]);
  return { id, type: "loadLocal", entries, files, rootName: "sample-repo" };
}

describe("worker handle: local source", () => {
  test("loadLocal then generate equals calling generate directly", async () => {
    const { ctx, posted } = makeCtx();
    const loaded = await send(ctx, posted, localRequest(1));
    expect(loaded).toMatchObject({
      type: "ok",
      data: { truncated: false, source: { kind: "local", name: "sample-repo" } },
    });

    const res = await send(ctx, posted, { id: 2, type: "generate", seed: "s1" });
    const direct = generate(
      normalize(fixtureEntries(), { kind: "local", name: "sample-repo" }),
      "s1",
    );
    expect(res).toEqual({ id: 2, type: "ok", data: direct });
    // A "build" progress message precedes the result.
    expect(posted.some((r) => r.type === "progress" && r.stage === "build")).toBe(true);
  });

  test("generate before any load -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    const res = await send(ctx, posted, { id: 1, type: "generate", seed: "s" });
    expect(res).toMatchObject({ type: "error", code: "no_source" });
  });

  test("fileChamber on an unknown path -> not_found", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, { id: 2, type: "fileChamber", path: "nope/missing.ts" });
    expect(res).toMatchObject({ type: "error", code: "not_found" });
  });

  test("fileChamber reports TODO line 3 and FIXME line 7 of src/util/strings.ts", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    await send(ctx, posted, { id: 2, type: "generate", seed: "s" });
    const res = await send(ctx, posted, {
      id: 3,
      type: "fileChamber",
      path: "src/util/strings.ts",
    });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const data = res.data as {
      scan: { todos: { line: number; tag: string }[] };
      chamber: { traps: unknown[] };
      binary?: boolean;
    };
    expect(data.scan.todos).toEqual(
      expect.arrayContaining([
        { line: 3, tag: "TODO" },
        { line: 7, tag: "FIXME" },
      ]),
    );
    expect(data.chamber.traps).toHaveLength(data.scan.todos.length);
    expect(data.binary).toBeUndefined();
  });

  test("fileChamber turns the file's functions into chests", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    await send(ctx, posted, { id: 2, type: "generate", seed: "s" });
    const res = await send(ctx, posted, {
      id: 3,
      type: "fileChamber",
      path: "src/util/strings.ts",
    });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const data = res.data as {
      chamber: { chests: { name: string; kind: string; line: number }[] };
    };
    expect(data.chamber.chests.map((c) => [c.kind, c.name, c.line])).toEqual([
      ["function", "upper", 2],
      ["function", "trim", 8],
    ]);
  });

  test("a binary file yields an empty chamber with binary: true", async () => {
    const { ctx, posted } = makeCtx();
    const png = { path: "logo.png", kind: "file" as const, size: 4 };
    const bin = { path: "blob.dat", kind: "file" as const, size: 3 };
    await send(ctx, posted, {
      id: 1,
      type: "loadLocal",
      entries: [png, bin],
      files: [
        ["logo.png", new File([new Uint8Array([137, 80, 78, 71])], "logo.png")],
        ["blob.dat", new File([new Uint8Array([1, 0, 2])], "blob.dat")], // NUL byte: sniffed as binary
      ],
      rootName: "r",
    });
    for (const path of ["logo.png", "blob.dat"]) {
      const res = await send(ctx, posted, { id: 2, type: "fileChamber", path });
      expect(res).toMatchObject({
        type: "ok",
        data: { text: "", binary: true, chamber: { chests: [], traps: [] } },
      });
    }
  });

  test("roomInterior returns files of the room and errors for unknown rooms", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const gen = await send(ctx, posted, { id: 2, type: "generate", seed: "s" });
    if (gen.type !== "ok") throw new Error("generate failed");
    const dungeon = gen.data as { rooms: { id: string; fileCount: number }[] };
    const entrance = dungeon.rooms[0];
    if (!entrance) throw new Error("no rooms");
    const res = await send(ctx, posted, { id: 3, type: "roomInterior", roomId: entrance.id });
    expect(res).toMatchObject({ type: "ok", data: { interior: { roomId: entrance.id } } });

    const missing = await send(ctx, posted, {
      id: 4,
      type: "roomInterior",
      roomId: "no/such/room",
    });
    expect(missing).toMatchObject({ type: "error", code: "not_found" });
  });

  test("text cache keeps at most TEXT_CACHE_LIMIT files", async () => {
    const { ctx, posted } = makeCtx();
    const count = TEXT_CACHE_LIMIT + 5;
    const names = Array.from({ length: count }, (_, i) => `f${i}.txt`);
    await send(ctx, posted, {
      id: 1,
      type: "loadLocal",
      entries: names.map((path) => ({ path, kind: "file" as const, size: 1 })),
      files: names.map((p) => [p, new File(["x"], p)] as [string, File]),
      rootName: "r",
    });
    for (const path of names) await send(ctx, posted, { id: 2, type: "fileChamber", path });
    expect(ctx.state.textCache.size).toBe(TEXT_CACHE_LIMIT);
    expect(ctx.state.textCache.has("f0.txt")).toBe(false);
    expect(ctx.state.textCache.has(`f${count - 1}.txt`)).toBe(true);
  });

  test("features: the fixture has tests, so src files without one are monsters; nothing is scanned yet", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, { id: 2, type: "features", now: Date.now() });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const data = res.data as { features: Record<string, { kind: string }[]>; notes: string[] };
    // tests/main.test.ts and tests/strings.test.ts exist: no "no tests found" note.
    expect(data.notes).toEqual([]);
    // strings has a test; math does not.
    expect(data.features["src/util/strings.ts"]?.map((f) => f.kind) ?? []).not.toContain("monster");
    expect(data.features["src/util/math.ts"]?.map((f) => f.kind)).toContain("monster");
    // The scan is empty until a later task, so there are no traps.
    expect(
      Object.values(data.features)
        .flat()
        .some((f) => f.kind === "trap"),
    ).toBe(false);
  });

  test("features: a labyrinthNames override reaches the signals", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, {
      id: 2,
      type: "features",
      now: 0,
      labyrinthNames: ["util"],
    });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const data = res.data as { features: Record<string, { kind: string }[]> };
    expect(data.features["src/util"]?.map((f) => f.kind)).toEqual(["labyrinth"]);
  });

  test("features before any load -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    expect(await send(ctx, posted, { id: 1, type: "features", now: 0 })).toMatchObject({
      type: "error",
      code: "no_source",
    });
  });
});

describe("worker handle: GitHub source", () => {
  const API = "https://api.github.com/repos/o/r";

  test("loadGithub reports resolve then tree progress and a summary", async () => {
    const table: Record<string, unknown> = {
      [API]: repoJson,
      [`${API}/commits/main`]: SHA,
      [`${API}/git/trees/${SHA}?recursive=1`]: treeJson,
    };
    const fetchFn = (async (input: RequestInfo | URL) => {
      const body = table[String(input)];
      if (body === undefined) return new Response("no", { status: 404 });
      return new Response(typeof body === "string" ? body : JSON.stringify(body));
    }) as typeof fetch;
    const { ctx, posted } = makeCtx(fetchFn);
    const res = await send(ctx, posted, { id: 1, type: "loadGithub", input: "o/r" });
    expect(res).toMatchObject({
      type: "ok",
      data: { source: { kind: "github", owner: "o", repo: "r", sha: SHA } },
    });
    const stages = posted
      .filter((r) => r.type === "progress")
      .map((r) => (r.type === "progress" ? r.stage : ""));
    expect(stages).toEqual(["resolve", "tree"]);
  });

  test("bad input -> bad_input with the parser message", async () => {
    const { ctx, posted } = makeCtx();
    const res = await send(ctx, posted, { id: 1, type: "loadGithub", input: "nonsense" });
    expect(res).toMatchObject({ type: "error", code: "bad_input" });
  });

  test("rate_limited passes through with resetAt", async () => {
    const fetchFn = (async () =>
      new Response("{}", {
        status: 403,
        headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1700000000" },
      })) as typeof fetch;
    const { ctx, posted } = makeCtx(fetchFn);
    const res = await send(ctx, posted, { id: 1, type: "loadGithub", input: "o/r" });
    expect(res).toEqual({
      id: 1,
      type: "error",
      code: "rate_limited",
      message: "GitHub rate limit reached",
      resetAt: 1_700_000_000_000,
    });
  });

  test("not_found passes through", async () => {
    const { ctx, posted } = makeCtx(); // default fetch answers 404
    const res = await send(ctx, posted, { id: 1, type: "loadGithub", input: "o/r" });
    expect(res).toMatchObject({ type: "error", code: "not_found" });
  });

  test("cancel during a pending load -> cancelled", async () => {
    // A fetch that never answers on its own; it only settles when aborted.
    const hanging = ((_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        );
      })) as typeof fetch;
    const { ctx, posted } = makeCtx(hanging);
    const pending = handle({ id: 7, type: "loadGithub", input: "o/r" }, ctx);
    await handle({ id: 8, type: "cancel", target: 7 }, ctx);
    await pending;
    expect(posted.filter((r) => r.type === "ok" || r.type === "error")).toEqual([
      { id: 7, type: "error", code: "cancelled", message: "Cancelled" },
    ]);
    expect(ctx.state.inflight.size).toBe(0);
  });
});

describe("worker handle: paths (search index)", () => {
  type PathsData = { files: string[]; dirs: string[] };

  test("paths before generate -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    expect(await send(ctx, posted, { id: 2, type: "paths" })).toMatchObject({
      type: "error",
      code: "no_source",
    });
  });

  test("lists every file and folder, sorted, hiding what is inside labyrinths", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    await send(ctx, posted, { id: 2, type: "generate", seed: "s" });
    const res = await send(ctx, posted, { id: 3, type: "paths" });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const { files, dirs } = res.data as PathsData;

    expect(files).toContain("src/util/strings.ts");
    expect(files).toContain("README.md");
    expect(dirs).toContain("src/util");
    // The labyrinth folder itself is searchable; its contents are not.
    expect(dirs).toContain("node_modules");
    expect(dirs).not.toContain("node_modules/left-pad");
    expect(files).not.toContain("node_modules/left-pad/index.js");
    // Code-unit order, no duplicates, files and folders kept apart.
    expect(files).toEqual([...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(dirs).toEqual([...dirs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(files.filter((f) => dirs.includes(f))).toEqual([]);
  });
});

// ---- content scanning (Task 19) -------------------------------------------------------------

type Scanned = Record<string, { lines: number; todos: { line: number; tag: string }[] }>;
const updates = (posted: Res[]): Scanned =>
  Object.assign(
    {},
    ...posted.flatMap((r) => (r.type === "scanUpdate" ? [r.results] : [])),
  ) as Scanned;

describe("worker handle: local scan", () => {
  test("scans the text files, finds the known TODO/FIXME, skips the PNG, and reports a summary", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, {
      id: 2,
      type: "scan",
      maxFiles: Infinity,
      maxBytes: Infinity,
    });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const found = updates(posted);
    expect(found["src/util/strings.ts"]?.todos).toEqual(
      expect.arrayContaining([
        { line: 3, tag: "TODO" },
        { line: 7, tag: "FIXME" },
      ]),
    );
    expect(found["assets/logo.png"]).toBeUndefined();
    expect(found["node_modules/left-pad/index.js"]).toBeUndefined(); // labyrinth contents are never read
    const summary = res.data as { scanned: number; skipped: number; failed: number };
    expect(summary.scanned).toBe(Object.keys(found).length);
    expect(summary.failed).toBe(0);
    // The results also live in the worker state, so `features` shows traps.
    const feats = await send(ctx, posted, { id: 3, type: "features", now: 0 });
    if (feats.type !== "ok") throw new Error(JSON.stringify(feats));
    const kinds = (feats.data as { features: Record<string, { kind: string }[]> }).features[
      "src/util/strings.ts"
    ]?.map((f) => f.kind);
    expect(kinds).toContain("trap");
  });

  test("posts one scanUpdate per batch of 50 and a progress event with done/total", async () => {
    const { ctx, posted } = makeCtx();
    const names = Array.from({ length: 120 }, (_, i) => `f${String(i).padStart(3, "0")}.txt`);
    await send(ctx, posted, {
      id: 1,
      type: "loadLocal",
      entries: names.map((path) => ({ path, kind: "file" as const, size: 8 })),
      files: names.map((p) => [p, new File(["// TODO x"], p)] as [string, File]),
      rootName: "r",
    });
    await send(ctx, posted, { id: 2, type: "scan", maxFiles: Infinity, maxBytes: Infinity });
    const batches = posted
      .filter((r) => r.type === "scanUpdate")
      .map((r) => (r.type === "scanUpdate" ? Object.keys(r.results).length : 0));
    expect(batches).toEqual([50, 50, 20]);
    const last = posted.filter((r) => r.type === "progress" && r.stage === "scan").at(-1);
    expect(last).toMatchObject({ done: 120, total: 120 });
  });

  test("files over 2 MB and binary files without a binary extension are skipped", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, {
      id: 1,
      type: "loadLocal",
      entries: [
        { path: "big.txt", kind: "file", size: 2 * 1024 * 1024 + 1 },
        { path: "blob.dat", kind: "file", size: 3 },
        { path: "ok.txt", kind: "file", size: 6 },
      ],
      files: [
        ["big.txt", new File(["TODO"], "big.txt")], // the listed size is what counts for the cap
        ["blob.dat", new File([new Uint8Array([1, 0, 2])], "blob.dat")],
        ["ok.txt", new File(["TODO x"], "ok.txt")],
      ],
      rootName: "r",
    });
    const res = await send(ctx, posted, {
      id: 2,
      type: "scan",
      maxFiles: Infinity,
      maxBytes: Infinity,
    });
    expect(Object.keys(updates(posted))).toEqual(["ok.txt"]);
    expect(res).toMatchObject({ type: "ok", data: { scanned: 1, skipped: 1, failed: 0 } });
  });

  test("the labyrinth override decides which folders are not scanned", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    await send(ctx, posted, {
      id: 2,
      type: "scan",
      maxFiles: Infinity,
      maxBytes: Infinity,
      labyrinthNames: ["util"],
    });
    const found = updates(posted);
    expect(found["src/util/strings.ts"]).toBeUndefined();
    expect(found["node_modules/left-pad/index.js"]).toBeDefined();
  });

  test("scanPlan counts the files the scan would read", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const plan = await send(ctx, posted, {
      id: 2,
      type: "scanPlan",
      maxFiles: Infinity,
      maxBytes: Infinity,
    });
    const scan = await send(ctx, posted, {
      id: 3,
      type: "scan",
      maxFiles: Infinity,
      maxBytes: Infinity,
    });
    if (plan.type !== "ok" || scan.type !== "ok") throw new Error("not ok");
    const { count, bytes } = plan.data as { count: number; bytes: number };
    const s = scan.data as { scanned: number; skipped: number; failed: number };
    expect(count).toBe(s.scanned + s.skipped + s.failed);
    expect(bytes).toBeGreaterThan(0);
  });

  test("the dungeon is identical before and after a scan", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const before = await send(ctx, posted, { id: 2, type: "generate", seed: "s1" });
    await send(ctx, posted, { id: 3, type: "scan", maxFiles: Infinity, maxBytes: Infinity });
    const after = await send(ctx, posted, { id: 4, type: "generate", seed: "s1" });
    if (before.type !== "ok" || after.type !== "ok") throw new Error("generate failed");
    expect(JSON.stringify(after.data)).toBe(JSON.stringify(before.data));
    expect(JSON.stringify(ctx.state.dungeon)).toBe(JSON.stringify(before.data));
  });

  test("scan before any load -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    expect(
      await send(ctx, posted, { id: 1, type: "scan", maxFiles: 1, maxBytes: 1 }),
    ).toMatchObject({ type: "error", code: "no_source" });
  });
});

describe("worker handle: GitHub scan", () => {
  const SRC = { kind: "github", owner: "o", repo: "r", sha: SHA, ref: "main" } as const;
  const fileCount = 40;
  const entries = Array.from({ length: fileCount }, (_, i) => ({
    path: `src/f${String(i).padStart(2, "0")}.ts`,
    kind: "file" as const,
    size: 10,
  }));

  /**
   * A fake raw.githubusercontent.com. Each request waits on `gate` (or a millisecond), tracks how many
   * are in flight, honours the abort signal, and answers with a TODO line (or the status `failAt` picks).
   */
  function fakeRaw(opts: { gate?: Promise<void>; failAt?: (n: number) => number | null } = {}) {
    const urls: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const n = urls.push(String(input));
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await new Promise<void>((resolve, reject) => {
          const sig = init?.signal;
          if (sig?.aborted) return reject(new Error("aborted"));
          sig?.addEventListener("abort", () => reject(new Error("aborted")));
          void (opts.gate ?? new Promise<void>((r) => setTimeout(r, 1))).then(() => resolve());
        });
      } finally {
        inFlight--;
      }
      const status = opts.failAt?.(n) ?? null;
      if (status !== null) return new Response("no", { status });
      return new Response("line one\n// TODO fix\n");
    }) as typeof fetch;
    return { fetchFn, urls, maxInFlight: () => maxInFlight };
  }

  /** A context whose state already holds a GitHub tree (the load itself is covered elsewhere). */
  function githubCtx(fetchFn: typeof fetch) {
    const made = makeCtx(fetchFn);
    made.ctx.state.tree = normalize(entries, SRC);
    return made;
  }

  test("requests at most maxFiles URLs and never more than 6 at once; results arrive in batches", async () => {
    const raw = fakeRaw();
    const { ctx, posted } = githubCtx(raw.fetchFn);
    const res = await send(ctx, posted, { id: 1, type: "scan", maxFiles: 30, maxBytes: 1e9 });
    expect(res).toMatchObject({ type: "ok", data: { scanned: 30, skipped: 0, failed: 0 } });
    expect(raw.urls).toHaveLength(30);
    expect(new Set(raw.urls).size).toBe(30);
    expect(raw.maxInFlight()).toBeLessThanOrEqual(6);
    expect(raw.maxInFlight()).toBeGreaterThan(1); // it really is concurrent
    expect(raw.urls[0]).toMatch(/^https:\/\/raw\.githubusercontent\.com\/o\/r\//);
    expect(posted.filter((r) => r.type === "scanUpdate").length).toBeGreaterThanOrEqual(2); // every 25 files, then the rest
    expect(Object.keys(updates(posted))).toHaveLength(30);
  });

  test("the byte budget limits what is downloaded", async () => {
    const raw = fakeRaw();
    const { ctx, posted } = githubCtx(raw.fetchFn);
    await send(ctx, posted, { id: 1, type: "scan", maxFiles: 1000, maxBytes: 100 }); // 10 files of 10 bytes
    expect(raw.urls).toHaveLength(10);
  });

  test("cancel stops new requests, aborts the ones in flight and replies cancelled", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const raw = fakeRaw({ gate });
    const { ctx, posted } = githubCtx(raw.fetchFn);
    const done = handle({ id: 1, type: "scan", maxFiles: 40, maxBytes: 1e9 }, ctx);
    await new Promise((r) => setTimeout(r, 20));
    expect(raw.urls).toHaveLength(6); // the pool is full and waiting
    await handle({ id: 2, type: "cancel", target: 1 }, ctx);
    release();
    await done;
    expect(raw.urls).toHaveLength(6); // nothing new started
    const final = posted
      .filter((r) => r.id === 1 && (r.type === "ok" || r.type === "error"))
      .at(-1);
    expect(final).toMatchObject({ type: "error", code: "cancelled" });
  });

  test("cancel keeps the results gathered so far", async () => {
    const raw = fakeRaw();
    const { ctx, posted } = githubCtx(raw.fetchFn);
    const done = handle({ id: 1, type: "scan", maxFiles: 40, maxBytes: 1e9 }, ctx);
    // Wait until the first flush (25 files) has been posted, then cancel.
    while (!posted.some((r) => r.type === "scanUpdate")) await new Promise((r) => setTimeout(r, 2));
    await handle({ id: 2, type: "cancel", target: 1 }, ctx);
    await done;
    expect(posted.filter((r) => r.id === 1 && r.type === "error").at(-1)).toMatchObject({
      code: "cancelled",
    });
    expect(Object.keys(ctx.state.scan).length).toBeGreaterThanOrEqual(25);
    expect(Object.keys(ctx.state.scan).length).toBeLessThan(40);
  });

  test("a 429 stops the scan cleanly: partial results first, then rate_limited with the count", async () => {
    const raw = fakeRaw({ failAt: (n) => (n === 8 ? 429 : null) });
    const { ctx, posted } = githubCtx(raw.fetchFn);
    const res = await send(ctx, posted, { id: 1, type: "scan", maxFiles: 40, maxBytes: 1e9 });
    expect(res).toMatchObject({ type: "error", code: "rate_limited" });
    const message = res.type === "error" ? res.message : "";
    expect(message).toMatch(/^GitHub content limit reached — scanned \d+ of 40 files\.$/);
    expect(raw.urls.length).toBeLessThan(40); // it stopped starting requests
    const scanned = Object.keys(updates(posted)).length;
    expect(scanned).toBeGreaterThan(0);
    expect(message).toContain(`scanned ${scanned} of`);
    // The partial results were posted before the error and are kept in the state.
    const errorAt = posted.findIndex((r) => r.type === "error");
    expect(posted.slice(errorAt).some((r) => r.type === "scanUpdate")).toBe(false);
    expect(Object.keys(ctx.state.scan)).toHaveLength(scanned);
  });

  test("a 403 also stops the scan; a 404 only skips that file", async () => {
    const forbidden = githubCtx(fakeRaw({ failAt: (n) => (n === 3 ? 403 : null) }).fetchFn);
    expect(
      await send(forbidden.ctx, forbidden.posted, {
        id: 1,
        type: "scan",
        maxFiles: 40,
        maxBytes: 1e9,
      }),
    ).toMatchObject({
      type: "error",
      code: "rate_limited",
    });

    const missing = githubCtx(fakeRaw({ failAt: (n) => (n === 3 ? 404 : null) }).fetchFn);
    const res = await send(missing.ctx, missing.posted, {
      id: 1,
      type: "scan",
      maxFiles: 40,
      maxBytes: 1e9,
    });
    expect(res).toMatchObject({ type: "ok", data: { scanned: 39, failed: 1 } });
  });

  test("scanPlan for GitHub reports count and bytes within the limits", async () => {
    const { ctx, posted } = githubCtx(fakeRaw().fetchFn);
    const res = await send(ctx, posted, { id: 1, type: "scanPlan", maxFiles: 25, maxBytes: 1e9 });
    expect(res).toEqual({ id: 1, type: "ok", data: { count: 25, bytes: 250 } });
  });
});
