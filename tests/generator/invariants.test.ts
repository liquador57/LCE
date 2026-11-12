import { describe, expect, test } from "vitest";
import type { Dungeon, Room } from "../../src/core/types";
import { checkCorridors, checkInterior } from "../helpers/invariants";
import type { RoomInterior } from "../../src/generator/interior";

// Hand-built dungeons. Coordinates are tiles; a room rect includes its wall ring.
//
//   A (0,0 5x5)     door (2,4) -> out tile (2,5)
//     |  hall tiles (2,5) (2,6) (2,7) (2,8)
//   B (0,9 5x5)     door (2,9) -> out tile (2,8)
const room = (id: string, x: number, y: number, doors: Room["doors"], parent?: string): Room => ({
  id,
  folders: [id],
  kind: parent === undefined ? "entrance" : "room",
  rect: { x, y, w: 5, h: 5 },
  ...(parent === undefined ? {} : { parent }),
  doors,
  fileCount: 1,
  bytes: 1,
});

const dungeon = (rooms: Room[], corridors: Dungeon["corridors"]): Dungeon => ({
  generatorVersion: 2,
  seed: "t",
  layout: "procedural",
  rooms,
  corridors,
  bounds: { w: 40, h: 40 },
});

const A = room("A", 0, 0, [{ x: 2, y: 4, to: "B" }]);
const B = room("B", 0, 9, [{ x: 2, y: 9, to: "A" }], "A");
const straight: [number, number][] = [
  [2, 5],
  [2, 6],
  [2, 7],
  [2, 8],
];

describe("checkCorridors", () => {
  test("a clean straight hall has no violations", () => {
    expect(checkCorridors(dungeon([A, B], [{ from: "A", to: "B", tiles: straight }]))).toEqual([]);
  });

  test("a hall running along a wall away from its door is a halo violation", () => {
    // (3,5) sits right under A's bottom wall but is not A's door-out tile.
    const tiles: [number, number][] = [
      [2, 5],
      [3, 5],
      [3, 6],
      [3, 7],
      [2, 7],
      [2, 8],
    ];
    const v = checkCorridors(dungeon([A, B], [{ from: "A", to: "B", tiles }]));
    expect(v).toHaveLength(1);
    expect(v[0]).toContain("halo");
  });

  test("halls from different parents sharing a tile overlap", () => {
    // X (-8,4) -> Y (8,4): a horizontal hall along y=6 crosses A->B at (2,6).
    const X = room("X", -8, 4, [{ x: -4, y: 6, to: "Y" }], "A");
    const Y = room("Y", 8, 4, [{ x: 8, y: 6, to: "X" }], "X");
    const across: [number, number][] = [];
    for (let x = -3; x <= 7; x++) across.push([x, 6]);
    const v = checkCorridors(
      dungeon(
        [A, B, X, Y],
        [
          { from: "A", to: "B", tiles: straight },
          { from: "X", to: "Y", tiles: across },
        ],
      ),
    );
    expect(v).toHaveLength(1);
    expect(v[0]).toContain("overlap");
  });

  test("halls from the same parent may share a trunk", () => {
    const A2 = room("A", 0, 0, [
      { x: 2, y: 4, to: "B" },
      { x: 2, y: 4, to: "C" },
    ]);
    const C = room("C", 6, 9, [{ x: 8, y: 9, to: "A" }], "A");
    const toC: [number, number][] = [
      [2, 5],
      [2, 6],
    ];
    for (let x = 3; x <= 8; x++) toC.push([x, 6]);
    toC.push([8, 7], [8, 8]);
    const v = checkCorridors(
      dungeon(
        [A2, B, C],
        [
          { from: "A", to: "B", tiles: straight },
          { from: "A", to: "C", tiles: toC },
        ],
      ),
    );
    expect(v).toEqual([]);
  });

  test("a hall tile inside a room is an inside violation", () => {
    const v = checkCorridors(
      dungeon([A, B], [{ from: "A", to: "B", tiles: [...straight, [2, 9]] }]),
    );
    expect(v.some((s) => s.startsWith("inside"))).toBe(true);
  });

  test("a broken hall is a shape violation", () => {
    const v = checkCorridors(
      dungeon(
        [A, B],
        [
          {
            from: "A",
            to: "B",
            tiles: [
              [2, 5],
              [2, 7],
              [2, 8],
            ],
          },
        ],
      ),
    );
    expect(v).toHaveLength(1);
    expect(v[0]).toContain("shape");
  });
});

describe("checkInterior", () => {
  // Hall (0,6 12x7). Chamber p (1,0 5x5) door (3,4): vestibule (3,5), hall wall at y=6.
  const base: RoomInterior = {
    roomId: "r",
    size: { w: 12, h: 13 },
    hall: { x: 0, y: 6, w: 12, h: 7 },
    chambers: [{ path: "p", rect: { x: 1, y: 0, w: 5, h: 5 }, door: { x: 3, y: 4 } }],
    shelf: [],
    exits: [],
  };

  test("a chamber one vestibule away from the hall is clean", () => {
    expect(checkInterior(base)).toEqual([]);
  });

  test("a chamber touching the hall is a halo violation", () => {
    const bad = {
      ...base,
      chambers: [{ path: "p", rect: { x: 1, y: 1, w: 5, h: 5 }, door: { x: 3, y: 5 } }],
    };
    expect(checkInterior(bad).some((s) => s.startsWith("halo"))).toBe(true);
  });

  test("two chambers sharing a wall is a halo violation", () => {
    const bad = {
      ...base,
      chambers: [
        ...base.chambers,
        { path: "q", rect: { x: 6, y: 0, w: 5, h: 5 }, door: { x: 8, y: 4 } },
      ],
    };
    expect(checkInterior(bad)).toEqual([expect.stringContaining("halo chamber p")]);
  });
});
