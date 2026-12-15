// Collapsed folders (spec-explorer.md section 7.3): big generated or vendored trees shown as one card with
// their totals; their contents are never listed, searched or opened.
export const DEFAULT_COLLAPSED: readonly string[] = [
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
export function isInCollapsed(path: string, names: readonly string[] = DEFAULT_COLLAPSED): boolean {
  const segments = path.split("/");
  segments.pop(); // drop the file name
  return segments.some((s) => names.includes(s));
}
