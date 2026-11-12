import { describe, expect, test, vi } from "vitest";
import type { Room } from "../../src/core/types";
import { generate } from "../../src/generator/generate";
import { generateFileChamber, generateRoomInterior } from "../../src/generator/interior";
import { normalize } from "../../src/scanner/normalize";
import {
  announceEnter,
  buildChamberItems,
  buildInteriorItems,
  buildOverviewItems,
  type A11yHandlers,
} from "../../src/ui/a11y";
import { fixtureEntries } from "../helpers/fixture";

const tree = normalize(fixtureEntries(), { kind: "local", name: "sample-repo" });
const dungeon = generate(tree, "s");
const sampleRoom = dungeon.rooms.find((r) => r.kind === "room") as Room;

function handlers(): A11yHandlers {
  return {
    goRoom: vi.fn(),
    openFile: vi.fn(),
    openCode: vi.fn(),
    select: vi.fn(),
    up: vi.fn(),
    search: vi.fn(),
    explore: vi.fn(),
  };
}

describe("buildOverviewItems", () => {
  test("one button per room; labels name the folder and its file count", () => {
    const h = handlers();
    const items = buildOverviewItems(dungeon, "sample-repo", h);
    expect(items).toHaveLength(dungeon.rooms.length);
    const item = items.find((i) => i.label.startsWith(`Enter ${sampleRoom.folders[0]} (`));
    expect(item?.label).toMatch(/^Enter .+ \(\d+ files?\)$/);
    item?.action();
    expect(h.goRoom).toHaveBeenCalledWith(sampleRoom.id);
  });
  test("the entrance is named after the repo", () => {
    const items = buildOverviewItems(dungeon, "sample-repo", handlers());
    expect(items.some((i) => i.label.startsWith("Enter sample-repo ("))).toBe(true);
  });
  test("labyrinths are inspected, never entered", () => {
    const lab: Room = {
      ...sampleRoom,
      id: "vendor_x",
      folders: ["vendor_x"],
      kind: "labyrinth",
      fileCount: 9,
    };
    const d = { ...dungeon, rooms: [...dungeon.rooms, lab] };
    const h = handlers();
    const item = buildOverviewItems(d, "r", h).find((i) => i.label.includes("vendor_x"));
    expect(item?.label).toBe("Inspect vendor_x (sealed labyrinth, 9 files)");
    item?.action();
    expect(h.select).toHaveBeenCalledWith("vendor_x");
    expect(h.goRoom).not.toHaveBeenCalled();
  });
  test("long lists are capped with a search shortcut as the last item", () => {
    const many = {
      ...dungeon,
      rooms: Array.from({ length: 400 }, (_, i): Room => ({
        ...sampleRoom,
        id: `d${i}`,
        folders: [`d${i}`],
      })),
    };
    const h = handlers();
    const items = buildOverviewItems(many, "r", h);
    expect(items.length).toBeLessThan(400);
    const last = items[items.length - 1];
    expect(last?.label).toMatch(/more/);
    last?.action();
    expect(h.search).toHaveBeenCalled();
  });
});

describe("buildOverviewItems with fog", () => {
  const entrance = dungeon.rooms.find((r) => r.kind === "entrance") as Room;
  const neighbours = dungeon.corridors
    .filter((c) => c.from === entrance.id || c.to === entrance.id)
    .map((c) => (c.from === entrance.id ? c.to : c.from));

  test("lists explored rooms plus rooms one corridor away, the latter as unexplored passages", () => {
    const explored = new Set([entrance.id]);
    const h = handlers();
    const items = buildOverviewItems(dungeon, "sample-repo", h, explored);
    expect(items).toHaveLength(1 + new Set(neighbours).size);
    expect(items.some((i) => i.label.startsWith("Enter sample-repo ("))).toBe(true);
    const passages = items.filter((i) => i.label.startsWith("Unexplored passage to "));
    expect(passages).toHaveLength(new Set(neighbours).size);
    passages[0]?.action();
    expect(h.explore).toHaveBeenCalledWith(neighbours[0]);
    expect(h.goRoom).not.toHaveBeenCalled();
  });
  test("a passage is named after the folder's last segment", () => {
    const target = dungeon.rooms.find((r) => r.id === neighbours[0]) as Room;
    const items = buildOverviewItems(dungeon, "sample-repo", handlers(), new Set([entrance.id]));
    const base = (target.folders[0] ?? target.id).split("/").pop();
    expect(items.some((i) => i.label === `Unexplored passage to ${base}`)).toBe(true);
  });
  test("without fog every room is listed", () => {
    expect(buildOverviewItems(dungeon, "sample-repo", handlers(), null)).toHaveLength(
      dungeon.rooms.length,
    );
  });
});

describe("buildInteriorItems", () => {
  const root = dungeon.rooms.find((r) => r.kind === "entrance") as Room;
  const files = tree.nodes.filter((n) => n.type === "file" && !n.path.includes("/"));
  const kids = dungeon.rooms.filter((r) => r.parent === root.id).map((r) => r.id);
  const interior = generateRoomInterior(root, files, kids, "s");

  test("Up first, then child rooms, then chambers", () => {
    const h = handlers();
    const items = buildInteriorItems(interior, h);
    expect(items[0]?.label).toBe("Up");
    items[0]?.action();
    expect(h.up).toHaveBeenCalled();
    const chamber = interior.chambers[0];
    expect(chamber).toBeTruthy();
    const open = items.find((i) => i.label === `Open ${chamber?.path}`);
    expect(open).toBeTruthy();
    open?.action();
    expect(h.openFile).toHaveBeenCalledWith(chamber?.path);
    expect(kids.length).toBeGreaterThan(0);
    for (const k of kids) {
      const it = items.find((i) => i.label === `Enter ${k}`);
      expect(it).toBeTruthy();
      it?.action();
      expect(h.goRoom).toHaveBeenCalledWith(k);
    }
  });
  test("shelf files are listed too", () => {
    const h = handlers();
    const it = buildInteriorItems({ ...interior, shelf: ["x/shelved.ts"] }, h).find(
      (i) => i.label === "Open x/shelved.ts (on the shelf)",
    );
    expect(it).toBeTruthy();
    it?.action();
    expect(h.openFile).toHaveBeenCalledWith("x/shelved.ts");
  });
});

describe("buildChamberItems", () => {
  const chamber = generateFileChamber(
    "src/util/strings.ts",
    10,
    [{ name: "upper", kind: "function", line: 2 }],
    [{ line: 3, tag: "TODO" }],
    "s",
  );
  test("lectern, chests, traps and Up with line numbers", () => {
    const h = handlers();
    const items = buildChamberItems(chamber, h);
    expect(items.map((i) => i.label)).toEqual([
      "Read code",
      "Function upper, line 2",
      "TODO, line 3",
      "Up",
    ]);
    items[0]?.action();
    expect(h.openCode).toHaveBeenLastCalledWith("src/util/strings.ts", 1);
    items[1]?.action();
    expect(h.openCode).toHaveBeenLastCalledWith("src/util/strings.ts", 2);
    items[2]?.action();
    expect(h.openCode).toHaveBeenLastCalledWith("src/util/strings.ts", 3);
    items[3]?.action();
    expect(h.up).toHaveBeenCalled();
  });
});

describe("announceEnter", () => {
  test("rooms use singular and plural", () => {
    expect(announceEnter({ kind: "room", name: "src/util", files: 5, exits: 2 })).toBe(
      "Entered src/util — 5 files, 2 exits",
    );
    expect(announceEnter({ kind: "room", name: "a", files: 1, exits: 1 })).toBe(
      "Entered a — 1 file, 1 exit",
    );
  });
  test("files and the overview", () => {
    expect(announceEnter({ kind: "file", name: "a.ts", chests: 2, traps: 1 })).toBe(
      "Entered a.ts — 2 functions, 1 TODO",
    );
    expect(announceEnter({ kind: "overview", name: "r", rooms: 3 })).toBe(
      "Back on the map of r — 3 rooms",
    );
  });
});
