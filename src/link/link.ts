// Shareable links (spec section 8): the page's #hash carries everything needed to rebuild the same
// dungeon -- which commit, which seed, and the settings. Pure functions, no DOM: the hash is passed
// in and out as a string, so everything here is unit tested.
//
// Format: #src=gh:owner/repo@<40-hex sha>&seed=<s>&fog=0|1&gv=<n>[&layout=down|right][&rooms=<n>][&lab=<a>,<b>,...]
//         #src=local&seed=<s>&fog=0|1&gv=<n>[...]   (a local folder cannot be inside a link)
// No `layout` key means the procedural layout, so links made before layouts existed still work.

import type { Layout } from "../core/types";

export type LinkState = {
  src: { kind: "gh"; owner: string; repo: string; sha: string } | { kind: "local" };
  seed: string;
  /** Fog of war on (carried through links; the toggle itself comes later). */
  fog: boolean;
  /** Generator version the link was made with (GENERATOR_VERSION at that time). */
  gv: number;
  /** Direct layout; absent means procedural (the default, never written to a link). */
  layout?: Exclude<Layout, "procedural">;
  /** Max rooms override; absent means the default. */
  rooms?: number;
  /** Labyrinth folder-name override; absent means the default list. */
  lab?: string[];
};

/** What to do when the page loads, decided from the hash alone. */
export type BootPlan =
  | { kind: "home" }
  | { kind: "gh"; state: LinkState }
  | { kind: "local"; state: LinkState }
  | { kind: "error"; message: string };

const MAX_SEED_LENGTH = 200;
const MAX_ROOMS = 2000;
const NAME = /^[A-Za-z0-9._-]+$/; // GitHub owner and repo names
const SHA = /^[0-9a-f]{40}$/;

// ---- encoding -------------------------------------------------------------------------------

/**
 * Writes a state as a hash, keys always in the order src, seed, fog, gv, layout, rooms, lab.
 * Seeds and labyrinth names go through encodeURIComponent, so `& = # % ,` inside them are safe;
 * the commas that separate list items are the only literal commas. An empty `lab` list is left
 * out (it cannot be told apart from "not set" in a link).
 */
export function encodeLink(s: LinkState): string {
  const src = s.src.kind === "local" ? "local" : `gh:${s.src.owner}/${s.src.repo}@${s.src.sha}`;
  const parts = [
    `src=${src}`,
    `seed=${encodeURIComponent(s.seed)}`,
    `fog=${s.fog ? 1 : 0}`,
    `gv=${s.gv}`,
  ];
  if (s.layout !== undefined) parts.push(`layout=${s.layout}`);
  if (s.rooms !== undefined) parts.push(`rooms=${s.rooms}`);
  if (s.lab !== undefined && s.lab.length > 0)
    parts.push(`lab=${s.lab.map(encodeURIComponent).join(",")}`);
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

/** Reads a hash back into a state, or explains in one sentence why it cannot. Unknown keys are ignored. */
export function decodeLink(hash: string): LinkState | { error: string } {
  const p = parseParams(hash);

  const rawSrc = p.get("src");
  if (rawSrc === undefined) return { error: "The link has no source." };
  const src = parseSrc(rawSrc);
  if ("error" in src) return src;

  const rawSeed = p.get("seed");
  if (rawSeed === undefined || rawSeed === "") return { error: "The link has no seed." };
  const seed = unescapeOrNull(rawSeed);
  if (seed === null) return { error: "The link's seed is not valid text." };
  if (seed.length > MAX_SEED_LENGTH)
    return { error: `The link's seed is longer than ${MAX_SEED_LENGTH} characters.` };

  const fogRaw = p.get("fog");
  if (fogRaw !== "0" && fogRaw !== "1") return { error: "The link's fog setting must be 0 or 1." };

  const gvRaw = p.get("gv");
  if (gvRaw === undefined || !/^[1-9]\d*$/.test(gvRaw))
    return { error: "The link's generator version is missing or invalid." };

  const state: LinkState = { src, seed, fog: fogRaw === "1", gv: Number(gvRaw) };

  const layoutRaw = p.get("layout");
  if (layoutRaw !== undefined) {
    if (layoutRaw !== "down" && layoutRaw !== "right")
      return { error: "The link's layout must be down or right." };
    state.layout = layoutRaw;
  }

  const roomsRaw = p.get("rooms");
  if (roomsRaw !== undefined) {
    const rooms = /^\d{1,4}$/.test(roomsRaw) ? Number(roomsRaw) : 0;
    if (rooms < 1 || rooms > MAX_ROOMS)
      return { error: `The link's room limit must be a whole number from 1 to ${MAX_ROOMS}.` };
    state.rooms = rooms;
  }

  const labRaw = p.get("lab");
  if (labRaw !== undefined) {
    const lab: string[] = [];
    for (const piece of labRaw.split(",")) {
      const name = unescapeOrNull(piece);
      if (name === null || name === "")
        return { error: "The link's labyrinth list has an empty or invalid name." };
      lab.push(name);
    }
    state.lab = lab;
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

// ---- seed validity -------------------------------------------------------------------------

// A UTF-16 "surrogate" is half of a character outside the basic plane (an emoji, say). A lone half is not
// valid text: encodeURIComponent throws on it, so it could never be written into a link.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** True when `seed` can be put in a link: it contains no unpaired surrogate half. */
export function isWellFormedSeed(seed: string): boolean {
  return !LONE_SURROGATE.test(seed);
}

// ---- default seeds --------------------------------------------------------------------------

// Exactly 64 short, friendly words. The count matters: `n % 64` picks one, so the list must not change
// order or length or the same number would give a different seed.
const WORDS = [
  "ember",
  "moss",
  "quartz",
  "willow",
  "copper",
  "lantern",
  "harbor",
  "thistle",
  "cinder",
  "meadow",
  "falcon",
  "garnet",
  "juniper",
  "marble",
  "nimbus",
  "orchid",
  "pebble",
  "raven",
  "saffron",
  "tundra",
  "umber",
  "velvet",
  "wren",
  "yarrow",
  "amber",
  "birch",
  "cobalt",
  "dune",
  "echo",
  "fern",
  "glade",
  "heron",
  "indigo",
  "jasper",
  "kelp",
  "lichen",
  "mistral",
  "nectar",
  "onyx",
  "plume",
  "quill",
  "ridge",
  "sorrel",
  "tansy",
  "ursa",
  "vale",
  "walnut",
  "zephyr",
  "acorn",
  "basalt",
  "clover",
  "drift",
  "elm",
  "flint",
  "grove",
  "hazel",
  "iris",
  "jade",
  "kestrel",
  "lotus",
  "maple",
  "nettle",
  "opal",
  "pine",
] as const;

/**
 * A readable default seed such as "ember-42". `n` is a non-negative integer chosen by the caller
 * (the UI passes the current time, the one non-deterministic input; it ends up in the link).
 */
export function defaultSeed(n: number): string {
  return `${WORDS[n % WORDS.length]}-${Math.floor(n / WORDS.length) % 100}`;
}
