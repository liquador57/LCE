// Fog of war on the overview map (spec section 9): which rooms you have explored, saved per
// repo + seed in localStorage, and the mask that tells the renderer which cells to show.
// The pure parts (Explored, explorationKey, revealMask, filterByExplored) are unit tested; the
// toolbar controls at the bottom are plain DOM.

import type { Dungeon, Room, SourceRef } from "../core/types";
import type { TileGrid } from "../render/raster";

/** Cells this close (Chebyshev: max of |dx| and |dy|) to the player are always visible. */
export const REVEAL_RADIUS = 6;
/** Saves to localStorage happen at most this often while rooms are being discovered. */
const SAVE_DEBOUNCE_MS = 500;

/**
 * The localStorage key for one repo + seed. A GitHub repo is pinned by its commit (a new commit
 * has different folders, so it starts fresh); a local folder is identified by its name only.
 */
export function explorationKey(src: SourceRef, seed: string): string {
  const who =
    src.kind === "github" ? `gh:${src.owner}/${src.repo}@${src.sha}` : `local:${src.name}`;
  return `lce:explored:${who}:${seed}`;
}

/** The browser's localStorage, or null when even touching it throws (blocked cookies, some private modes). */
function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * The set of overview room ids the player has explored, saved as a JSON array under `key`.
 * Storage is optional everywhere: every access is wrapped in try/catch, and if it fails the set
 * simply lives in memory for this visit. Writes are debounced; call flush() before the page goes away.
 */
export class Explored {
  private ids = new Set<string>();
  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Goes up on every change, so callers can cache work (like the fog mask) and redo it only when this moves. */
  revision = 0;

  /** `storage` undefined = the browser's localStorage; null = memory only. */
  constructor(
    private readonly key: string,
    private readonly storage: Storage | null = defaultStorage(),
  ) {
    try {
      const parsed: unknown = JSON.parse(this.storage?.getItem(key) ?? "null");
      if (Array.isArray(parsed))
        for (const id of parsed) if (typeof id === "string") this.ids.add(id);
    } catch {
      // unreadable storage or bad JSON: start fresh
    }
  }

  get size(): number {
    return this.ids.size;
  }

  has(id: string): boolean {
    return this.ids.has(id);
  }

  /** Marks a room explored. Returns true when it was new (and so worth redrawing for). */
  add(id: string): boolean {
    if (this.ids.has(id)) return false;
    this.ids.add(id);
    this.revision++;
    this.dirty = true;
    this.timer ??= setTimeout(() => this.flush(), SAVE_DEBOUNCE_MS);
    return true;
  }

  /**
   * Whole-number percentage of the `total` rooms that are explored. `isKnown` limits the count to ids
   * that are rooms of the current layout (saved ids from another generator version are ignored).
   */
  percent(total: number, isKnown?: (id: string) => boolean): number {
    if (total <= 0) return 0;
    let n = 0;
    for (const id of this.ids) if (!isKnown || isKnown(id)) n++;
    return Math.round((100 * n) / total);
  }

  /** Forgets everything, in memory and in storage. */
  reset(): void {
    this.ids.clear();
    this.revision++;
    this.dirty = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    try {
      this.storage?.removeItem(this.key);
    } catch {
      // nothing to clean up if storage is unavailable
    }
  }

  /** Writes now if there is anything unsaved (also what the debounce timer calls). */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dirty) return;
    this.dirty = false;
    try {
      this.storage?.setItem(this.key, JSON.stringify([...this.ids]));
    } catch {
      // quota or blocked: keep going in memory
    }
  }
}

/**
 * One byte per grid cell: 1 = shown, 0 = fogged (the format Renderer.setFog and the minimap take).
 * Shown are: every cell of an explored room (walls included), every tile of a corridor that touches an
 * explored room (so you can see where the passages lead), and everything within `radius` of the player.
 */
export function revealMask(
  grid: TileGrid,
  explored: { has(id: string): boolean },
  player: { x: number; y: number },
  radius: number = REVEAL_RADIUS,
  dungeon?: Dungeon,
): Uint8Array {
  const { w, h } = grid;
  const mask = new Uint8Array(w * h);

  if (dungeon) {
    for (const room of dungeon.rooms) {
      if (!explored.has(room.id)) continue;
      const { x, y, w: rw, h: rh } = room.rect;
      for (let yy = Math.max(0, y); yy < Math.min(h, y + rh); yy++) {
        mask.fill(1, yy * w + Math.max(0, x), yy * w + Math.min(w, x + rw)); // one row of the rect at a time
      }
    }
    for (const c of dungeon.corridors) {
      if (!explored.has(c.from) && !explored.has(c.to)) continue;
      for (const [x, y] of c.tiles) if (x >= 0 && y >= 0 && x < w && y < h) mask[y * w + x] = 1;
    }
  }

  // The square window around the player (Chebyshev distance is exactly a square), clipped to the grid.
  for (let y = Math.max(0, player.y - radius); y <= Math.min(h - 1, player.y + radius); y++) {
    mask.fill(
      1,
      y * w + Math.max(0, player.x - radius),
      y * w + Math.min(w - 1, player.x + radius) + 1,
    );
  }
  return mask;
}

/** The overview room id under a world position (labels sit on a room's top wall, so they count as inside), or null. */
function roomIdAt(grid: TileGrid, rooms: readonly Room[], x: number, y: number): string | null {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  if (cx < 0 || cy < 0 || cx >= grid.w || cy >= grid.h) return null;
  const i = grid.roomAt[cy * grid.w + cx] as number;
  return i < 0 ? null : (rooms[i]?.id ?? null);
}

/** Keeps the entities / labels that are not in a room at all, or stand in an explored one. */
export function filterByExplored<T extends { x: number; y: number }>(
  items: readonly T[],
  grid: TileGrid,
  rooms: readonly Room[],
  explored: { has(id: string): boolean },
): T[] {
  return items.filter((it) => {
    const id = roomIdAt(grid, rooms, it.x, it.y);
    return id === null || explored.has(id);
  });
}

// ---- toolbar controls ------------------------------------------------------------------------

export type FogControlsHandlers = {
  /** The Fog button was pressed (the app flips the state and calls setEnabled). */
  onToggle(): void;
  /** "Yes" was chosen in the reset confirmation. */
  onReset(): void;
};

export type FogControls = {
  setEnabled(on: boolean): void;
  setPercent(percent: number): void;
};

/**
 * Adds "Fog" (a toggle button), the "Explored N%" text and a "Reset" button with an inline
 * "Reset exploration? Yes / No" question (no window.confirm) just before the toolbar's last button.
 * The percentage and Reset only show while fog is on.
 */
export function mountFogControls(
  toolbar: HTMLElement,
  enabled: boolean,
  handlers: FogControlsHandlers,
): FogControls {
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className: string,
    text: string,
  ): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };
  const btn = (className: string, text: string, onClick: () => void): HTMLButtonElement => {
    const b = make("button", className, text);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  };

  const toggle = btn("tool-btn fog-toggle", "Fog", () => handlers.onToggle());
  const label = make("span", "fog-percent", "");
  label.setAttribute("role", "status");
  const reset = btn("tool-btn fog-reset", "Reset", () => ask(true));
  const question = make("span", "fog-confirm", "Reset exploration? ");
  question.append(
    btn("tool-btn", "Yes", () => {
      ask(false);
      handlers.onReset();
      toggle.focus();
    }),
    btn("tool-btn", "No", () => {
      ask(false);
      reset.focus();
    }),
  );

  /** Swaps the Reset button for the Yes / No question and back. */
  function ask(open: boolean): void {
    question.hidden = !open;
    reset.hidden = open;
  }

  const group = make("div", "fog-controls", "");
  group.append(toggle, label, reset, question);
  toolbar.insertBefore(group, toolbar.lastElementChild); // before the Details button

  function setEnabled(on: boolean): void {
    toggle.setAttribute("aria-pressed", String(on));
    label.hidden = !on;
    ask(false);
    reset.hidden = !on;
  }
  setEnabled(enabled);
  return {
    setEnabled,
    setPercent: (p) => {
      label.textContent = `Explored ${p}%`;
    },
  };
}
