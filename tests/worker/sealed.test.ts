import { describe, expect, test } from "vitest";
import { createState, handle, type Ctx } from "../../src/worker/handler";
import type {
  FileDetailsData,
  FolderFilesData,
  PathsData,
  Req,
  Res,
} from "../../src/worker/protocol";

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

describe("sealed collapsed folders (search, listing and file access)", () => {
  test("search hides collapsed contents but keeps the collapsed folder itself", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "layout" });
    const { files, dirs } = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(dirs).toEqual(expect.arrayContaining(["node_modules", "web/dist"]));
    expect(dirs.some((d) => d.startsWith("node_modules/"))).toBe(false);
    expect(files).toEqual(["src/a.ts"]);
  });

  test("a collapsed folder's files are never listed or opened", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "layout" });
    const listed = await ask<FolderFilesData>(ctx, posted, {
      type: "folderFiles",
      cardId: "node_modules",
    });
    expect(listed).toEqual({ files: [], collapsed: true });
    await expect(
      ask(ctx, posted, { type: "fileDetails", path: "node_modules/lib/index.js" }),
    ).rejects.toThrow("not_found");
    await expect(ask(ctx, posted, { type: "fileDetails", path: "src/a.ts" })).resolves.toBeTruthy();
  });

  test("a custom collapsed list decides what is sealed", async () => {
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, REPO);
    await ask(ctx, posted, { type: "layout", collapsedNames: ["src"] });
    const { files } = await ask<PathsData>(ctx, posted, { type: "paths" });
    expect(files).toContain("node_modules/lib/index.js");
    expect(files).not.toContain("src/a.ts");
    await expect(ask(ctx, posted, { type: "fileDetails", path: "src/a.ts" })).rejects.toThrow(
      "not_found",
    );
  });

  test("file details work for files named constructor, toString and __proto__", async () => {
    const names = ["constructor", "toString", "__proto__"];
    const { ctx, posted } = makeCtx();
    await load(ctx, posted, {
      ...Object.fromEntries(names.map((n) => [n, "// TODO x\n"])),
      "src/a.ts": "a\n",
    });
    await ask(ctx, posted, { type: "layout" });
    for (const name of names) {
      const d = await ask<FileDetailsData>(ctx, posted, { type: "fileDetails", path: name });
      expect(d.scan.todos).toHaveLength(1);
      expect(Object.hasOwn(ctx.state.scan, name)).toBe(true);
    }
    expect(Object.getPrototypeOf(ctx.state.scan)).toBeNull();
  });
});
