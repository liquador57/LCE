import type { Dungeon } from "../../src/core/types";

/** Tiny text render of the overview map: '#' wall ring, '.' room floor, '+' door, ':' corridor. */
export function renderDungeonAscii(d: Dungeon): string {
  const grid: string[][] = Array.from({ length: d.bounds.h }, () =>
    Array<string>(d.bounds.w).fill(" "),
  );
  const set = (x: number, y: number, ch: string): void => {
    const row = grid[y];
    if (row && x >= 0 && x < d.bounds.w) row[x] = ch;
  };
  for (const c of d.corridors) for (const [x, y] of c.tiles) set(x, y, ":");
  for (const r of d.rooms) {
    for (let y = r.rect.y; y < r.rect.y + r.rect.h; y++) {
      for (let x = r.rect.x; x < r.rect.x + r.rect.w; x++) {
        const edge =
          y === r.rect.y ||
          y === r.rect.y + r.rect.h - 1 ||
          x === r.rect.x ||
          x === r.rect.x + r.rect.w - 1;
        set(x, y, edge ? "#" : ".");
      }
    }
    for (const door of r.doors) set(door.x, door.y, "+");
  }
  return grid.map((row) => row.join("").trimEnd()).join("\n");
}
