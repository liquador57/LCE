import { describe, expect, test } from "vitest";
import { createState, handle, type Ctx } from "../../src/worker/handler";
import type { FeaturesData, FileChamberData, PathsData, Req, Res } from "../../src/worker/protocol";

function makeCtx() {
  const posted: Res[] = [];
  const ctx: Ctx = {
    state: createState(),
    post: (r) => posted.push(r),
    fetchFn: (async () => new Response("", { status: 404 })) as typeof fetch,
  };
  return { ctx, posted };
}

type Body = Req extends infer R ? (R extends Req ? Omit<R, "id"> : never) : never;
let nextId = 1;
/** Sends a request; resolves with the ok data, or rejects with the error reply. */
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

/** Loads a small local folder given as path -> content. Folders are implied by the file paths. */
async function load(ctx: Ctx, posted: Res[], contents: Record<string, string>): Promise<void> {
  const paths = Object.keys(contents);
  const dirs = new Set<string>();
  for (const p of paths) {
    const segs = p.split("/");
    for (let i = 1; i < segs.length; i++) dirs.add(segs.slice(0, i).join("/"));
  }
  const entries = [
    ...[...dirs].map((path) => ({ path, kind: "dir" as const, size: 0 })),
    ...paths.map((path) => ({
      path,
      kind: "file" as const,
      size: (contents[path] as string).length,
    })),
  ];
  const files: [string, File][] = paths.map((p) => [
    p,
    new File([contents[p] as string], p.split("/").pop() as string),
  ]);
  await ask(ctx, posted, { type: "loadLocal", entries, files, rootName: "r" });
}

const REPO = {
  "src/a.ts": "export const a = 1;\n",
  "node_modules/lib/index.js": "module.exports = 1;\n",
  "node_modules/lib/deep/x.js": "x\n",
  "web/dist/bundle.js": "bundle\n",
};

describe("sealed labyrinths (search and file access)", () => {
  test("search hides labyrinth contents but keeps the labyrinth folder itself", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "generate", seed: "s" });
    const { files, dirs } = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(files).toEqual(["src/a.ts"]);
    expect(dirs).toContain("node_modules");
    expect(dirs).toContain("web/dist");
    expect(dirs).not.toContain("node_modules/lib");
    expect(dirs).not.toContain("node_modules/lib/deep");
  });

  test("still hidden when rooms= is so small that labyrinths are merged into ordinary rooms", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    const dungeon = await ask<{ rooms: { kind: string }[] }>(ctx, posted, {
      type: "generate",
      seed: "s",
      options: { maxRooms: 1 },
    });
    expect(dungeon.rooms.some((r) => r.kind === "labyrinth")).toBe(false); // the premise: no labyrinth room left
    const { files, dirs } = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(files).toEqual(["src/a.ts"]);
    expect(dirs).not.toContain("node_modules/lib");
  });

  test("a custom labyrinth list decides what is sealed", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "generate", seed: "s", options: { labyrinthNames: ["src"] } });
    const { files } = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(files).toEqual([
      "node_modules/lib/deep/x.js",
      "node_modules/lib/index.js",
      "web/dist/bundle.js",
    ]);
  });

  test("a file inside a sealed folder cannot be opened, even when its room was merged", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "generate", seed: "s", options: { maxRooms: 1 } });
    await expect(
      ask(ctx, posted, { type: "fileChamber", path: "node_modules/lib/index.js" }),
    ).rejects.toThrow(/Sealed/);
    await expect(ask(ctx, posted, { type: "fileChamber", path: "src/a.ts" })).resolves.toBeTruthy();
  });
});

describe("files named like Object.prototype members (worker round trip)", () => {
  test("scan, features and file chambers work for constructor, toString and __proto__", async () => {
    const { ctx, posted } = makeCtx();
    const todo = "// TODO: fix\nconst x = 1;\n";
    await load(ctx, posted, {
      constructor: todo,
      toString: todo,
      ["__proto__"]: todo,
      "src/a.ts": "const a = 1;\n",
    });
    await ask(ctx, posted, { type: "generate", seed: "s" });
    await ask(ctx, posted, { type: "scan", maxFiles: Infinity, maxBytes: Infinity });
    const { features } = await ask<FeaturesData>(ctx, posted, { type: "features", now: 0 });
    for (const name of ["constructor", "toString", "__proto__"]) {
      expect(Object.hasOwn(features, name)).toBe(true);
      expect(features[name]?.some((f) => f.kind === "trap")).toBe(true);
      const chamber = await ask<FileChamberData>(ctx, posted, { type: "fileChamber", path: name });
      expect(chamber.scan.todos).toHaveLength(1); // the saved scan result was found under its own key
    }
    expect(Object.hasOwn(features, "src/a.ts")).toBe(false);
  });
});

describe("layouts reach the interiors", () => {
  test("a direct dungeon gives direct (seed-free) file chambers", async () => {
    const chamberFor = async (seed: string, layout: "down" | "procedural") => {
      const { ctx, posted } = makeCtx();
      await load(ctx, posted, {
        "src/a.ts": "export function a() {}\nexport function b() {}\n// TODO x\n",
      });
      await ask(ctx, posted, { type: "generate", seed, options: { layout } });
      return (await ask<FileChamberData>(ctx, posted, { type: "fileChamber", path: "src/a.ts" }))
        .chamber;
    };
    expect(await chamberFor("one", "down")).toEqual(await chamberFor("two", "down"));
    const proc = await chamberFor("one", "procedural");
    const down = await chamberFor("one", "down");
    expect(down.chests[0]?.y).toBe((down.size.w - 2 + 1) >> 1);
    expect(proc.chests.map((c) => c.line)).toEqual(down.chests.map((c) => c.line));
  });
});
