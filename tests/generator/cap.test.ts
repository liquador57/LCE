import { describe, expect, it } from "vitest";
import { capRooms } from "../../src/generator/cap";
import { DEFAULT_LABYRINTHS, buildFolderTree } from "../../src/generator/folders";
import type { FolderNode } from "../../src/generator/folders";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";

const local = { kind: "local", name: "t" } as const;

/** Every folder path in the tree (iterative). */
function allFolderPaths(root: FolderNode): string[] {
  const out: string[] = [];
  const stack = [root];
  while (stack.length > 0) {
    const n = stack.pop() as FolderNode;
    out.push(n.path);
    stack.push(...n.children);
  }
  return out;
}

const fixtureRoot = () =>
  buildFolderTree(normalize(fixtureEntries(), local), DEFAULT_LABYRINTHS, "fixture");

describe("capRooms", () => {
  it("under the cap gives one group per folder", () => {
    const root = fixtureRoot();
    const groups = capRooms(root, 400);
    const paths = allFolderPaths(root);
    expect(groups.length).toBe(paths.length);
    for (const g of groups) expect(g.folders.length).toBe(1);
    const entrance = groups.filter((g) => g.kind === "entrance");
    expect(entrance.length).toBe(1);
    expect(entrance[0]?.id).toBe("/");
    expect(entrance[0]?.parentId).toBeUndefined();
  });

  it("marks labyrinths and sets parentId", () => {
    const groups = capRooms(fixtureRoot(), 400);
    for (const g of groups.filter((x) => x.kind === "labyrinth")) {
      expect(g.parentId).toBeDefined();
    }
  });

  it("caps a 100k-file synthetic tree at 400 rooms, losing no folder or file", () => {
    const root = buildFolderTree(
      makeSyntheticTree(100_000, "cap"),
      DEFAULT_LABYRINTHS,
      "synthetic",
    );
    const paths = allFolderPaths(root);
    expect(paths.length).toBeGreaterThan(400);
    const groups = capRooms(root, 400);
    expect(groups.length).toBeLessThanOrEqual(400);
    const seen = groups.flatMap((g) => g.folders).sort();
    expect(seen).toEqual([...paths].sort());
    expect(groups.reduce((s, g) => s + g.fileCount, 0)).toBe(root.fileCount);
    expect(groups.reduce((s, g) => s + g.bytes, 0)).toBe(root.bytes);
  });

  it("file counts sum to the root total with and without capping", () => {
    const root = fixtureRoot();
    for (const max of [400, 3, 1]) {
      const groups = capRooms(root, max);
      expect(groups.reduce((s, g) => s + g.fileCount, 0)).toBe(root.fileCount);
    }
  });

  it("never merges the entrance and keeps parentIds pointing at surviving groups", () => {
    const root = buildFolderTree(makeSyntheticTree(5_000, "cap2"), DEFAULT_LABYRINTHS, "s");
    const groups = capRooms(root, 20);
    expect(groups.length).toBeLessThanOrEqual(20);
    expect(groups.filter((g) => g.kind === "entrance").length).toBe(1);
    const ids = new Set(groups.map((g) => g.id));
    for (const g of groups) if (g.parentId !== undefined) expect(ids.has(g.parentId)).toBe(true);
  });

  it("is deterministic", () => {
    const root = buildFolderTree(makeSyntheticTree(20_000, "cap3"), DEFAULT_LABYRINTHS, "s");
    expect(capRooms(root, 100)).toEqual(capRooms(root, 100));
  });

  it("maxRooms 1 leaves only the entrance holding everything", () => {
    const root = fixtureRoot();
    const groups = capRooms(root, 1);
    expect(groups.length).toBe(1);
    expect(groups[0]?.kind).toBe("entrance");
    expect([...(groups[0]?.folders ?? [])].sort()).toEqual(allFolderPaths(root).sort());
  });

  it("merges ordinary leaves before labyrinths", () => {
    const root = fixtureRoot();
    const labs = capRooms(root, 400).filter((g) => g.kind === "labyrinth").length;
    expect(labs).toBeGreaterThan(0);
    const total = allFolderPaths(root).length;
    const groups = capRooms(root, total - 1);
    expect(groups.filter((g) => g.kind === "labyrinth").length).toBe(labs);
  });
});
