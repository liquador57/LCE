import { deriveRng } from "../../src/core/rng";
import { normalize } from "../../src/scanner/normalize";
import type { FileTree, RawEntry } from "../../src/core/types";

/**
 * Deterministic fake repo for performance tests. Same (fileCount, seed) -> same tree.
 *
 * Shape:
 * - ~10% of files live under `node_modules/pkgN/...` (one package folder per ~12 files).
 * - The rest live in ~1 folder per 12 files, nested up to 8 levels deep (`src/...`).
 *   Each new folder picks a random earlier folder as parent, skipping those already at depth 8.
 * - Only files are emitted; `normalize` adds the missing folder entries.
 */
export function makeSyntheticTree(fileCount: number, seed: string): FileTree {
  const rng = deriveRng(seed, "synthTree");
  const nmCount = Math.floor(fileCount * 0.1);
  const mainCount = fileCount - nmCount;

  // Main folders: index 0 is "src" at depth 1.
  const paths: string[] = [];
  const depths: number[] = [];
  const folderTotal = Math.max(1, Math.ceil(mainCount / 12));
  for (let i = 0; i < folderTotal; i++) {
    if (i === 0) {
      paths.push("src");
      depths.push(1);
      continue;
    }
    let parent = rng.int(0, i - 1);
    // Depth cap: climb back to index 0 if the pick is already too deep (rare, bounded retries).
    for (let tries = 0; tries < 8 && (depths[parent] as number) >= 8; tries++) {
      parent = rng.int(0, i - 1);
    }
    if ((depths[parent] as number) >= 8) parent = 0;
    paths.push(`${paths[parent] as string}/d${i}`);
    depths.push((depths[parent] as number) + 1);
  }

  const entries: RawEntry[] = [];
  for (let i = 0; i < mainCount; i++) {
    const folder = paths[rng.int(0, paths.length - 1)] as string;
    entries.push({ path: `${folder}/f${i}.ts`, kind: "file", size: rng.int(10, 20000) });
  }
  const pkgTotal = Math.max(1, Math.ceil(nmCount / 12));
  for (let i = 0; i < nmCount; i++) {
    const pkg = rng.int(0, pkgTotal - 1);
    entries.push({
      path: `node_modules/pkg${pkg}/lib/m${i}.js`,
      kind: "file",
      size: rng.int(10, 20000),
    });
  }
  return normalize(entries, { kind: "local", name: "synthetic" });
}
