import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { TEXT_CACHE_LIMIT, createState, handle, type Ctx } from "../../src/worker/handler";
import type { Req, Res } from "../../src/worker/protocol";
import { fixtureEntries } from "../helpers/fixture";
import { buildLayout } from "../../src/layout/build";
import { normalize } from "../../src/scanner/normalize";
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
  test("loadLocal then layout equals calling buildLayout directly", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, { id: 2, type: "layout" });
    const direct = buildLayout(
      normalize(fixtureEntries(), { kind: "local", name: "sample-repo" }),
      "sample-repo",
    );
    expect(res).toEqual({ id: 2, type: "ok", data: direct });
  });

  test("layout before any load -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    const res = await send(ctx, posted, { id: 1, type: "layout" });
    expect(res).toMatchObject({ type: "error", code: "no_source" });
  });

  test("fileDetails on an unknown path -> not_found", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, { id: 2, type: "fileDetails", path: "nope/missing.ts" });
    expect(res).toMatchObject({ type: "error", code: "not_found" });
  });

  test("fileDetails reports TODO line 3, FIXME line 7 and the outline of src/util/strings.ts", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    const res = await send(ctx, posted, {
      id: 2,
      type: "fileDetails",
      path: "src/util/strings.ts",
    });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const data = res.data as {
      scan: { todos: { line: number; tag: string }[] };
      symbols: { kind: string; name: string; line: number }[];
      binary?: boolean;
    };
    expect(data.scan.todos).toEqual(
      expect.arrayContaining([
        { line: 3, tag: "TODO" },
        { line: 7, tag: "FIXME" },
      ]),
    );
    expect(data.symbols.map((s) => [s.kind, s.name, s.line])).toEqual([
      ["function", "upper", 2],
      ["function", "trim", 8],
    ]);
    expect(data.binary).toBeUndefined();
    // Remembered, so a snapshot exported later carries the counts.
    expect(ctx.state.scan["src/util/strings.ts"]?.todos.length).toBe(data.scan.todos.length);
  });

  test("a binary file has no text and binary: true", async () => {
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
      const res = await send(ctx, posted, { id: 2, type: "fileDetails", path });
      expect(res).toMatchObject({ type: "ok", data: { text: "", binary: true, symbols: [] } });
    }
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
    for (const path of names) await send(ctx, posted, { id: 2, type: "fileDetails", path });
    expect(ctx.state.textCache.size).toBe(TEXT_CACHE_LIMIT);
    expect(ctx.state.textCache.has("f0.txt")).toBe(false);
    expect(ctx.state.textCache.has(`f${count - 1}.txt`)).toBe(true);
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

  test("paths before the layout -> no_source", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    expect(await send(ctx, posted, { id: 2, type: "paths" })).toMatchObject({
      type: "error",
      code: "no_source",
    });
  });

  test("lists every file and folder, sorted, hiding what is inside collapsed folders", async () => {
    const { ctx, posted } = makeCtx();
    await send(ctx, posted, localRequest(1));
    await send(ctx, posted, { id: 2, type: "layout" });
    const res = await send(ctx, posted, { id: 3, type: "paths" });
    if (res.type !== "ok") throw new Error(JSON.stringify(res));
    const { files, dirs } = res.data as PathsData;

    expect(files).toContain("src/util/strings.ts");
    expect(files).toContain("README.md");
    expect(dirs).toContain("src/util");
    // The collapsed folder itself is searchable; its contents are not.
    expect(dirs).toContain("node_modules");
    expect(dirs).not.toContain("node_modules/left-pad");
    expect(files).not.toContain("node_modules/left-pad/index.js");
    // Code-unit order, no duplicates, files and folders kept apart.
    expect(files).toEqual([...files].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(dirs).toEqual([...dirs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(files.filter((f) => dirs.includes(f))).toEqual([]);
  });
});
