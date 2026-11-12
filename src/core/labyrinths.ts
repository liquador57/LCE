// Folders that are "labyrinths": big generated/vendored trees shown as one maze room
// instead of being explored (spec 5.2).
export const DEFAULT_LABYRINTHS: readonly string[] = [
  "node_modules",
  "vendor",
  ".git",
  "dist",
  "build",
  "out",
  "target",
  "__pycache__",
  ".venv",
  "venv",
  "bower_components",
  ".next",
  ".nuxt",
  "Pods",
  "third_party",
];

/**
 * True when any FOLDER segment of `path` (not the file name itself) exactly equals
 * one of `names`. Case-sensitive.
 */
export function isInLabyrinth(
  path: string,
  names: readonly string[] = DEFAULT_LABYRINTHS,
): boolean {
  const segments = path.split("/");
  segments.pop(); // drop the file name
  return segments.some((s) => names.includes(s));
}
