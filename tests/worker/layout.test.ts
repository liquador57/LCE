import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { createState, handle, type Ctx } from "../../src/worker/handler";
import type {
  FileDetailsData,
  FolderFilesData,
  LayoutData,
  PathsData,
  Req,
  Res,
} from "../../src/worker/protocol";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";

const FIXTURE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "sample-repo");

function makeCtx(): { ctx: Ctx; posted: Res[] } {
  const posted: Res[] = [];
  const fetchFn = (async () => new Response("", { status: 404 })) as typeof fetch;
  return { ctx: { state: createState(), post: (r) => posted.push(r), fetchFn }, posted };
}

type Body = Req extends infer R ? (R extends Req ? Omit<R, "id"> : never) : never;
let nextId = 1;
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

async function loaded(): Promise<{ ctx: Ctx; posted: Res[] }> {
  const { ctx, posted } = makeCtx();
  const entries = fixtureEntries();
  const files: [string, File][] = entries
    .filter((e) => e.kind === "file")
    .map((e) => [e.path, new File([readFileSync(join(FIXTURE_ROOT, e.path))], e.path)]);
  await ask(ctx, posted, { type: "loadLocal", entries, files, rootName: "sample-repo" });
  return { ctx, posted };
}

describe("layout", () => {
  test("answers with the grid: one card per folder, the root first", async () => {
    const { ctx, posted } = await loaded();
    const l = await ask<LayoutData>(ctx, posted, { type: "layout" });
    expect(l.cards[0]?.id).toBe("");
    expect(l.cards[0]?.label).toBe("sample-repo");
    expect(l.cards.map((c) => c.id)).toContain("src/app/ui");
    expect(l.edges.length).toBe(l.cards.length - 1);
  });

  test("needs a source first", async () => {
    const { ctx, posted } = makeCtx();
    await expect(ask(ctx, posted, { type: "layout" })).rejects.toThrow("no_source");
  });

  test("search paths are available after a layout; collapsed contents are not listed", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    const p = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(p.dirs).toContain("node_modules");
    expect(p.files.some((f) => f.startsWith("node_modules/"))).toBe(false);
  });

  test("a 5,000-file layout stays small enough to send", async () => {
    const { ctx, posted } = makeCtx();
    ctx.state.tree = makeSyntheticTree(5_000, "size");
    const t0 = performance.now();
    const l = await ask<LayoutData>(ctx, posted, { type: "layout" });
    const ms = performance.now() - t0;
    const bytes = JSON.stringify(l).length;
    console.log(`layout of 5,000 files: ${ms.toFixed(1)} ms, ${(bytes / 1024).toFixed(0)} KB`);
    expect(bytes).toBeLessThan(200 * 1024);
    expect(ms).toBeLessThan(500); // logged; the real target (20 ms) is checked in tests/layout/perf.test.ts
  });
});

describe("folderFiles", () => {
  test("lists a folder's files with category and tag", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    const d = await ask<FolderFilesData>(ctx, posted, { type: "folderFiles", cardId: "assets" });
    expect(d.collapsed).toBe(false);
    expect(d.files.map((f) => [f.path, f.category, f.tag])).toEqual([
      ["assets/data.json", "data", "JSON"],
      ["assets/logo.png", "media", "PNG"],
      ["assets/style.css", "style", "CSS"],
    ]);
  });

  test("a collapsed folder lists nothing", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    const d = await ask<FolderFilesData>(ctx, posted, {
      type: "folderFiles",
      cardId: "node_modules",
    });
    expect(d).toEqual({ files: [], collapsed: true });
  });

  test("a compacted card lists the files of every merged folder", async () => {
    const { ctx, posted } = makeCtx();
    const entries = [
      { path: "a/b/c/x.ts", kind: "file" as const, size: 1 },
      { path: "a/b/c/y.md", kind: "file" as const, size: 1 },
    ];
    await ask(ctx, posted, { type: "loadLocal", entries, files: [], rootName: "r" });
    const l = await ask<LayoutData>(ctx, posted, { type: "layout" });
    expect(l.cards.map((c) => c.id)).toEqual(["", "a/b/c"]);
    const d = await ask<FolderFilesData>(ctx, posted, { type: "folderFiles", cardId: "a/b/c" });
    expect(d.files.map((f) => f.path)).toEqual(["a/b/c/x.ts", "a/b/c/y.md"]);
  });

  test("an unknown card", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    await expect(ask(ctx, posted, { type: "folderFiles", cardId: "nope" })).rejects.toThrow(
      "not_found",
    );
  });
});

describe("fileDetails", () => {
  test("text, line count and symbols of a source file", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    const d = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "src/util/strings.ts",
    });
    expect(d.text.length).toBeGreaterThan(0);
    expect(d.scan.lines).toBeGreaterThan(0);
    expect(d.symbols.length).toBeGreaterThan(0);
  });

  test("a binary file has no text", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    const d = await ask<FileDetailsData>(ctx, posted, {
      type: "fileDetails",
      path: "assets/logo.png",
    });
    expect(d.binary).toBe(true);
    expect(d.text).toBe("");
  });

  test("files inside a collapsed folder are sealed", async () => {
    const { ctx, posted } = await loaded();
    await ask(ctx, posted, { type: "layout" });
    await expect(
      ask(ctx, posted, { type: "fileDetails", path: "node_modules/left-pad/index.js" }),
    ).rejects.toThrow("not_found");
  });
});
