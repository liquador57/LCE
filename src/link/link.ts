// Shareable links: the page's #hash carries what is needed to show the same picture again -- which
// commit, the layout version, and optionally the selected folder and the collapsed-folder list.
// Pure functions, no DOM: the hash is passed in and out as a string, so everything here is unit tested.
//
// Format: #src=gh:owner/repo@<40-hex sha>&lv=<n>[&focus=<path>][&collapsed=<a>,<b>,...]
//         #src=local&lv=<n>[...]   (a local folder cannot be inside a link)
//
// Links made by earlier versions (with seed=, fog=, gv=, rooms=, layout=) still open the right repo:
// those keys are ignored, and the old `lab=` list is read as `collapsed=`.

export type LinkState = {
  src: { kind: "gh"; owner: string; repo: string; sha: string } | { kind: "local" };
  /** Layout version the link was made with (LAYOUT_VERSION then); absent in links from older versions. */
  lv?: number;
  /** The folder card to select and zoom to (its id, a folder path; "" is the root). */
  focus?: string;
  /** Collapsed-folder names override; absent means the default list. */
  collapsed?: string[];
};

/** What to do when the page loads, decided from the hash alone. */
export type BootPlan =
  | { kind: "home" }
  | { kind: "gh"; state: LinkState }
  | { kind: "local"; state: LinkState }
  | { kind: "error"; message: string };

const NAME = /^[A-Za-z0-9._-]+$/; // GitHub owner and repo names
const SHA = /^[0-9a-f]{40}$/;
const MAX_FOCUS_LENGTH = 1000;

// ---- encoding -------------------------------------------------------------------------------

/**
 * Writes a state as a hash, keys always in the order src, lv, focus, collapsed. The focus path and
 * folder names go through encodeURIComponent, so `& = # % ,` inside them are safe; the commas that
 * separate list items are the only literal commas. An empty list is left out.
 */
export function encodeLink(s: LinkState): string {
  const src = s.src.kind === "local" ? "local" : `gh:${s.src.owner}/${s.src.repo}@${s.src.sha}`;
  const parts = [`src=${src}`];
  if (s.lv !== undefined) parts.push(`lv=${s.lv}`);
  if (s.focus !== undefined) parts.push(`focus=${encodeURIComponent(s.focus)}`);
  if (s.collapsed !== undefined && s.collapsed.length > 0)
    parts.push(`collapsed=${s.collapsed.map(encodeURIComponent).join(",")}`);
  return "#" + parts.join("&");
}

// ---- decoding -------------------------------------------------------------------------------

/** Splits "a=1&b=2" into pairs on the FIRST "=" of each part. The first occurrence of a key wins. */
function parseParams(hash: string): Map<string, string> {
  const params = new Map<string, string>();
  const body = hash.startsWith("#") ? hash.slice(1) : hash;
  for (const part of body.split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    const key = eq < 0 ? part : part.slice(0, eq);
    const value = eq < 0 ? "" : part.slice(eq + 1);
    if (!params.has(key)) params.set(key, value);
  }
  return params;
}

/** decodeURIComponent, but a malformed escape (like "%E0%A4%A") gives null instead of throwing. */
function unescapeOrNull(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function parseSrc(raw: string): LinkState["src"] | { error: string } {
  if (raw === "local") return { kind: "local" };
  const m = /^gh:([^/@]+)\/([^/@]+)@(.*)$/.exec(raw);
  if (!m) return { error: "The link's source is not understood." };
  const [, owner = "", repo = "", sha = ""] = m;
  if (!NAME.test(owner) || !NAME.test(repo))
    return { error: "The link names an invalid GitHub repository." };
  if (!SHA.test(sha)) return { error: "The link's commit must be a 40-character hex SHA." };
  return { kind: "gh", owner, repo, sha };
}

function parseList(raw: string): string[] | null {
  const out: string[] = [];
  for (const piece of raw.split(",")) {
    const name = unescapeOrNull(piece);
    if (name === null || name === "") return null;
    out.push(name);
  }
  return out;
}

/** Reads a hash back into a state, or explains in one sentence why it cannot. Unknown keys are ignored. */
export function decodeLink(hash: string): LinkState | { error: string } {
  const p = parseParams(hash);

  const rawSrc = p.get("src");
  if (rawSrc === undefined) return { error: "The link has no source." };
  const src = parseSrc(rawSrc);
  if ("error" in src) return src;
  const state: LinkState = { src };

  const lv = p.get("lv");
  if (lv !== undefined) {
    if (!/^[1-9]\d{0,5}$/.test(lv)) return { error: "The link's layout version is invalid." };
    state.lv = Number(lv);
  }

  const focus = p.get("focus");
  if (focus !== undefined) {
    const path = unescapeOrNull(focus);
    if (path === null || path.length > MAX_FOCUS_LENGTH)
      return { error: "The link's folder is not valid text." };
    state.focus = path;
  }

  // `lab` is what links from the dungeon version called the same list.
  const rawList = p.get("collapsed") ?? p.get("lab");
  if (rawList !== undefined) {
    const list = parseList(rawList);
    if (!list) return { error: "The link's collapsed-folder list has an empty or invalid name." };
    state.collapsed = list;
  }
  return state;
}

/** Decides what the app does at startup from `location.hash`. */
export function bootPlan(hash: string): BootPlan {
  if (hash === "" || hash === "#") return { kind: "home" };
  const state = decodeLink(hash);
  if ("error" in state) return { kind: "error", message: state.error };
  return { kind: state.src.kind === "gh" ? "gh" : "local", state };
}
