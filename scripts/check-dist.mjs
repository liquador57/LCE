/* global console, process -- Node globals; this file is not covered by the TypeScript config */
// Checks dist/ after `npm run build` (see checkDist.mjs for the rules). CI runs it; exits 1 on a problem.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { checkDist } from "./checkDist.mjs";
import { MODEL_FILE, MODEL_SHA256, checkModel } from "./handsPackManifest.mjs";

const DIST = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push({ path: relative(DIST, p).split("\\").join("/"), size: statSync(p).size });
  }
  return out;
}

const listing = walk(DIST);
const model = join(DIST, "hands", MODEL_FILE);
let sha = "";
try {
  sha = checkModel(readFileSync(model)).sha256;
} catch {
  // missing: reported by checkDist
}
const problems = checkDist(
  listing,
  readFileSync(join(DIST, "index.html"), "utf8"),
  (p) => readFileSync(join(DIST, p), "utf8"),
  sha,
  MODEL_SHA256,
);
if (problems.length > 0) {
  for (const p of problems) console.error(`dist: ${p}`);
  process.exit(1);
}
const total = listing.reduce((s, f) => s + f.size, 0);
const pack = listing.filter((f) => f.path.startsWith("hands/")).reduce((s, f) => s + f.size, 0);
console.log(
  `dist ok: app shell ${((total - pack) / 1024).toFixed(0)} KB, hand pack ${(pack / 1024 / 1024).toFixed(1)} MB`,
);
