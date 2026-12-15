// No game words anywhere a person reads them (spec-explorer.md section 10.5): string literals and
// template literals in src/, plus index.html and README.md.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BANNED =
  /\b(dungeons?|rooms?|corridors?|doors?|players?|walk(?:ing|s)?|fog|labyrinths?|boss(?:es)?|traps?|monsters?|chests?|cobwebs?|lecterns?|chambers?|seeds?|reroll)\b/i;

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...tsFiles(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

/** The text inside "...", '...' and `...` literals (template expressions left out). Comments are skipped. */
function literals(code: string): string[] {
  const out: string[] = [];
  const re =
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g;
  for (const m of code.matchAll(re)) {
    const s = m[0];
    if (s.startsWith("//") || s.startsWith("/*")) continue;
    out.push(s.slice(1, -1).replace(/\$\{[^}]*\}/g, " "));
  }
  return out;
}

describe("wording", () => {
  for (const file of tsFiles(join(ROOT, "src"))) {
    const rel = file.slice(ROOT.length + 1).replace(/\\/g, "/");
    test(rel, () => {
      const hits = literals(readFileSync(file, "utf8")).filter((s) => BANNED.test(s));
      expect(hits).toEqual([]);
    });
  }

  test("index.html", () => {
    expect(readFileSync(join(ROOT, "index.html"), "utf8")).not.toMatch(BANNED);
  });

  test("README.md says what LCE is now and covers the camera", () => {
    const readme = readFileSync(join(ROOT, "README.md"), "utf8");
    const hits = readme.split("\n").filter((line) => BANNED.test(line));
    expect(hits).toEqual([]);
    expect(readme).toMatch(/camera/i);
  });
});
