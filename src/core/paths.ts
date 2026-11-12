// Path helpers. Paths use forward slashes with no leading "./".

/** The id of the entrance room (the repo's root folder). No real folder path can be "/", so it never clashes. */
export const ENTRANCE_ROOM_ID = "/";

/** Code-unit order (plain < and >), never locale-aware, so every machine sorts alike. */
export function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parent folder, or "" for a top-level path. */
export function dirname(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** Last path segment. */
export function basename(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

/** Lowercase extension without the dot; "" for none and for dotfiles like ".gitignore". */
export function extOf(p: string): string {
  const name = basename(p);
  const i = name.lastIndexOf(".");
  return i <= 0 ? "" : name.slice(i + 1).toLowerCase();
}
