// The accessibility list: for the level on screen, a list of buttons that do the same things
// walking and clicking do, so the dungeon can be used without seeing the canvas. This file only
// builds the labels and wires them to callbacks (pure, unit tested); panels.ts draws the buttons.

import type { Dungeon } from "../core/types";
import type { FileChamber, RoomInterior } from "../generator/interior";

export type A11yItem = { label: string; action: () => void };

/** The things a button can ask the explorer to do (app.ts provides them). */
export type A11yHandlers = {
  /** Walk into a room (overview or a child exit). */
  goRoom(roomId: string): void;
  openFile(path: string): void;
  /** Show a file's code at a line (file chambers). */
  openCode(path: string, line: number): void;
  /** Select a folder (what clicking a labyrinth does: details only). */
  select(path: string): void;
  up(): void;
  search(): void;
};

/** Long lists are cut here; the last button points at search instead. */
const MAX_ITEMS = 200;

const plural = (n: number, one: string, many = one + "s"): string => `${n} ${n === 1 ? one : many}`;

/** Cuts `items` to MAX_ITEMS and, if something was cut, appends a "press / to search" button. */
function capped(items: A11yItem[], what: string, h: A11yHandlers): A11yItem[] {
  if (items.length <= MAX_ITEMS) return items;
  const hidden = items.length - MAX_ITEMS;
  return [...items.slice(0, MAX_ITEMS), { label: `${hidden} more ${what}: search to find them (/)`, action: () => h.search() }];
}

export function buildOverviewItems(dungeon: Dungeon, repoName: string, h: A11yHandlers): A11yItem[] {
  const items = dungeon.rooms.map((room): A11yItem => {
    const folder = room.folders[0] ?? room.id;
    if (room.kind === "labyrinth") {
      return {
        label: `Inspect ${folder} (sealed labyrinth, ${plural(room.fileCount, "file")})`,
        action: () => h.select(folder),
      };
    }
    const name = room.kind === "entrance" ? repoName : folder;
    return { label: `Enter ${name} (${plural(room.fileCount, "file")})`, action: () => h.goRoom(room.id) };
  });
  return capped(items, "rooms", h);
}

export function buildInteriorItems(interior: RoomInterior, h: A11yHandlers): A11yItem[] {
  const items: A11yItem[] = [{ label: "Up", action: () => h.up() }];
  for (const e of interior.exits) {
    if (!e.up) items.push({ label: `Enter ${e.roomId}`, action: () => h.goRoom(e.roomId) });
  }
  for (const c of interior.chambers) items.push({ label: `Open ${c.path}`, action: () => h.openFile(c.path) });
  for (const p of interior.shelf) items.push({ label: `Open ${p} (on the shelf)`, action: () => h.openFile(p) });
  // Keep "Up" first even when the list is cut.
  return capped(items, "files", h);
}

const KIND_LABEL = { function: "Function", class: "Class", section: "Section" } as const;

export function buildChamberItems(chamber: FileChamber, h: A11yHandlers): A11yItem[] {
  const path = chamber.path;
  const items: A11yItem[] = [{ label: "Read code", action: () => h.openCode(path, 1) }];
  for (const c of chamber.chests) {
    items.push({ label: `${KIND_LABEL[c.kind]} ${c.name}, line ${c.line}`, action: () => h.openCode(path, c.line) });
  }
  for (const t of chamber.traps) items.push({ label: `${t.tag}, line ${t.line}`, action: () => h.openCode(path, t.line) });
  // Cut the long middle, never the way out.
  return [...capped(items, "items", h), { label: "Up", action: () => h.up() }];
}

/** What the screen-reader announcer says after a level change. */
export type Arrival =
  | { kind: "overview"; name: string; rooms: number }
  | { kind: "room"; name: string; files: number; exits: number }
  | { kind: "file"; name: string; chests: number; traps: number };

export function announceEnter(a: Arrival): string {
  switch (a.kind) {
    case "overview":
      return `Back on the map of ${a.name} — ${plural(a.rooms, "room")}`;
    case "room":
      return `Entered ${a.name} — ${plural(a.files, "file")}, ${plural(a.exits, "exit")}`;
    case "file":
      return `Entered ${a.name} — ${plural(a.chests, "function")}, ${plural(a.traps, "TODO")}`;
  }
}
