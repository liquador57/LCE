import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import { buildLayout } from "../../src/layout/build";
import type { FileTree } from "../../src/core/types";
import { createState, handle, type Ctx } from "../../src/worker/handler";
import type { FileDetailsData, Req, Res, SnapshotSourceData } from "../../src/worker/protocol";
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

  test("local opt-in includes text files, but not binaries or collapsed contents", async () => {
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
    await ask(ctx, posted, { type: "layout" });
    await ask(ctx, posted, { type: "fileDetails", path: "a.ts" }); // only a.ts is fetched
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
  const r = parseSnapshotData(buildSnapshotData({ tree, scan, texts }));
  if ("error" in r) throw new Error(r.error);
  return r;
}

describe("loadSnapshot (offline)", () => {
  async function exported(includeText: boolean): Promise<{ data: SnapshotSourceData }> {
    const { ctx, posted } = makeCtx();
    await loadFixture(ctx, posted);
    await ask(ctx, posted, { type: "layout" });
    // Opening a file records its line and TODO counts; the snapshot carries them.
    await ask(ctx, posted, { type: "fileDetails", path: "src/util/strings.ts" });
    return {
      data: await ask<SnapshotSourceData>(ctx, posted, { type: "exportSnapshot", includeText }),
    };
  }

  test("lays out the same picture as the exporting session", async () => {
    const { data } = await exported(false);
    const snap = snapshotOf(data.tree, null, data.scan);
    const { ctx, posted } = makeCtx();
    const summary = await ask<{ fileCount: number }>(ctx, posted, {
      type: "loadSnapshot",
      data: snap,
    });
    expect(summary.fileCount).toBeGreaterThan(10);
    const layout = await ask(ctx, posted, { type: "layout" });
    expect(JSON.stringify(layout)).toBe(JSON.stringify(buildLayout(data.tree, "sample-repo")));
  });

  test("a file without embedded text says the contents are missing", async () => {
    const { data } = await exported(false);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, { type: "loadSnapshot", data: snapshotOf(data.tree, null, data.scan) });
    await ask(ctx, posted, { type: "layout" });
    const ch = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBe(true);
    expect(ch.text).toBe("");
    expect(ch.symbols).toEqual([]);
    // The line and TODO numbers travelled with the snapshot.
    expect(ch.scan.todos.length).toBeGreaterThan(0);
  });

  test("with embedded text the file is complete", async () => {
    const { data } = await exported(true);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, {
      type: "loadSnapshot",
      data: snapshotOf(data.tree, data.texts, data.scan),
    });
    await ask(ctx, posted, { type: "layout" });
    const ch = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBeUndefined();
    expect(ch.text).toContain("export");
    expect(ch.symbols.length).toBeGreaterThan(0);
  });

  test("a binary file is still reported as binary", async () => {
    const { data } = await exported(true);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, {
      type: "loadSnapshot",
      data: snapshotOf(data.tree, data.texts, data.scan),
    });
    await ask(ctx, posted, { type: "layout" });
    const ch = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "assets/logo.png",
    });
    expect(ch.binary).toBe(true);
  });

  test("a GitHub snapshot never touches the network, not even to open files", async () => {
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
    await ask(ctx, posted, { type: "layout" });
    const withText = await ask<FileDetailsData>(ctx, posted, { type: "fileDetails", path: "a.ts" });
    expect(withText.text).toBe("export const a = 1;\n");
    const without = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "src/b.ts",
    });
    expect(without.unavailable).toBe(true);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  test("loading a normal source afterwards leaves offline mode", async () => {
    const { data } = await exported(false);
    const { ctx, posted } = makeCtx();
    await ask(ctx, posted, { type: "loadSnapshot", data: snapshotOf(data.tree, null, data.scan) });
    await loadFixture(ctx, posted);
    await ask(ctx, posted, { type: "layout" });
    const ch = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "src/util/strings.ts",
    });
    expect(ch.unavailable).toBeUndefined();
    expect(ch.text).toContain("export");
  });
});
