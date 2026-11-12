import { describe, expect, test } from "vitest";
import { computeFeatures } from "../../src/signals/signals";
import { buildInteriorView } from "../../src/ui/scenes";
import { generateRoomInterior } from "../../src/generator/interior";
import { ownGet, pathRecord } from "../../src/core/records";
import type { FileNode, FileTree, Room } from "../../src/core/types";
import type { ScanResults } from "../../src/scanner/contentScan";

// Files whose names are also properties of every ordinary JS object.
const NAMES = ["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"];
const file = (path: string, size: number): FileNode => ({ path, type: "file", size, ext: "" });
const tree = (): FileTree => ({
  source: { kind: "local", name: "t" },
  truncated: false,
  nodes: [...NAMES.map((n, i) => file(n, 1000 + i)), file("src/a.ts", 5)].map((n) => ({
    ...n,
    ext: n.path.endsWith(".ts") ? "ts" : "",
  })),
});

describe("path-keyed records with prototype-looking names", () => {
  test("pathRecord keeps every name an ordinary key, ownGet ignores inherited ones", () => {
    const r = pathRecord<number>();
    for (const [i, n] of NAMES.entries()) r[n] = i;
    expect(Object.keys(r).sort()).toEqual([...NAMES].sort());
    expect(Object.getPrototypeOf(r)).toBeNull();
    for (const [i, n] of NAMES.entries()) expect(ownGet(r, n)).toBe(i);
    // A plain object (what a message from the worker becomes) inherits these names:
    expect(({} as Record<string, number>)["constructor"]).toBeDefined();
    expect(ownGet({} as Record<string, number>, "constructor")).toBeUndefined();
    expect(ownGet({} as Record<string, number>, "__proto__")).toBeUndefined();
  });

  test("computeFeatures works for files named like Object.prototype members", () => {
    const scan: ScanResults = pathRecord();
    for (const n of NAMES) scan[n] = { lines: 3, todos: [{ line: 1, tag: "TODO" }] };
    const f = computeFeatures(tree(), scan, 0);
    // Every such file is a trap (it has a TODO) and the biggest ones are bosses.
    for (const n of NAMES) expect(ownGet(f, n)?.some((x) => x.kind === "trap")).toBe(true);
    expect(Object.keys(f)).toEqual(expect.arrayContaining(NAMES));
    expect(Object.getPrototypeOf(f)).toBeNull(); // "__proto__" did not change the prototype
  });

  test("scan results for a plain-object scan (e.g. from a snapshot) also work", () => {
    const scan = JSON.parse(
      '{"__proto__": {"lines": 1, "todos": [{"line": 1, "tag": "TODO"}]}}',
    ) as ScanResults;
    const f = computeFeatures(tree(), scan, 0);
    expect(ownGet(f, "__proto__")?.some((x) => x.kind === "trap")).toBe(true);
    expect(ownGet(f, "constructor")?.some((x) => x.kind === "trap") ?? false).toBe(false);
  });

  test("a view built from a cloned (plain-object) feature map does not choke on those names", () => {
    const room: Room = {
      id: "r",
      folders: [""],
      kind: "room",
      rect: { x: 0, y: 0, w: 9, h: 9 },
      parent: "/",
      doors: [],
      fileCount: 6,
      bytes: 0,
    };
    const files = tree().nodes.filter((n) => n.type === "file");
    const interior = generateRoomInterior(room, files, [], "s");
    // structuredClone gives back ordinary objects, like postMessage does.
    const features = structuredClone(computeFeatures(tree(), pathRecord(), 0));
    expect(() => buildInteriorView(interior, features)).not.toThrow();
    // With no feature for "constructor", the inherited function must not be mistaken for one.
    expect(() => buildInteriorView(interior, {})).not.toThrow();
  });
});
