import { it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../src/generator/generate";
import { normalize } from "../../src/scanner/normalize";
import type { RawEntry } from "../../src/core/types";
import { checkCrossings, checkCorridors, checkRoomGaps } from "../helpers/invariants";

function walk(root: string, rel = "", out: RawEntry[] = []): RawEntry[] {
  for (const name of readdirSync(join(root, rel)).sort()) {
    const p = rel ? `${rel}/${name}` : name;
    const st = statSync(join(root, p));
    if (st.isDirectory()) walk(root, p, out);
    else out.push({ path: p, kind: "file", size: st.size });
  }
  return out;
}
it("real", { timeout: 300000 }, () => {
  for (const pkg of ["@typescript-eslint", ""]) {
    const entries = walk(join("node_modules", pkg));
    const tree = normalize(entries, { kind: "local", name: pkg || "nm" });

    for (const layout of ["procedural", "down"] as const) {
      const t = performance.now();
      const d = generate(tree, "s", { labyrinthNames: [], layout });
      console.log(
        pkg || "ALL",
        entries.length,
        "files",
        d.corridors.length,
        "halls",
        Math.round(performance.now() - t) + "ms",
        "badX",
        checkCrossings(d).length,
        "viol",
        checkCorridors(d).length,
        checkRoomGaps(d, 3).length,
        d.bounds,
      );
    }
  }
});
