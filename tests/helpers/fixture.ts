import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RawEntry } from "../../src/core/types";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "sample-repo");

/**
 * Walks tests/fixtures/sample-repo and returns raw entries (paths relative to the
 * fixture root, forward slashes). No `modified`, so snapshots do not depend on checkout time.
 * Iterative (explicit stack) like every tree walk in LCE.
 */
export function fixtureEntries(): RawEntry[] {
  const out: RawEntry[] = [];
  const stack: string[] = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    for (const d of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const path = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) {
        out.push({ path, kind: "dir", size: 0 });
        stack.push(path);
      } else {
        out.push({ path, kind: "file", size: statSync(join(ROOT, path)).size });
      }
    }
  }
  return out;
}
