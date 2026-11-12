# LCE Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Liquador's Code Explorer: a static, browser-only app that turns a public GitHub repo or a dropped local folder into a deterministic, explorable three-level dungeon with repo signals, shareable seed links, and a fog-of-war toggle.

**Architecture:** Pure, separately tested modules (`core`, `scanner`, `generator`, `signals`, `outline`, `link`) run inside one Web Worker. The main thread only owns input, Canvas 2D rendering, and DOM panels. Data flows one way: source → `FileTree` → `Dungeon` → features/interiors → render.

**Tech Stack:** TypeScript (strict), Vite, Vitest, ESLint (flat config + typescript-eslint), Prettier, Playwright (dev only). Zero runtime dependencies. Node 24.

**Spec:** `docs/spec.md` (approved 2026-11-12). Read it alongside this plan; section numbers below (§) refer to it.

## Global Constraints

- Zero runtime dependencies (`dependencies` in `package.json` stays empty).
- No `Math.random()`, `Date.now()`, `localeCompare`, or `Intl.Collator` in `src/core`, `src/scanner/normalize.ts`, `src/generator`, `src/signals`, `src/outline`, `src/link` (enforced by ESLint `no-restricted-properties`/`no-restricted-syntax`).
- All path ordering uses `comparePaths` (code-unit order).
- Layout coordinates are integer tile units.
- `maxRooms` default 400; labyrinth list default per §5.2; room side `clamp(5, 15, 4 + round(sqrt(fileCount)))`; labyrinth 7×7; interior chamber cap 48.
- Bosses: top 1% / 5% / 10% text files by size → tiers 1/2/3. Glow ≤ 14 days, cobwebs ≥ 365 days (local only).
- GitHub scan defaults: 300 files, 20 MB cap, concurrency 6. Local scan: text files ≤ 2 MB.
- Network only to `https://api.github.com` and `https://raw.githubusercontent.com`. No tokens anywhere.
- Link hash keys: `src`, `seed`, `fog`, `gv`, optional `rooms`, `lab`. `GENERATOR_VERSION = 1`.
- UI copy, exact: drop-zone privacy line "Your folder is read in this browser and never uploaded."
- Code style: comment the non-obvious parts; the owner is new to TypeScript and game rendering.
- Line endings: LF (`.gitattributes`: `* text=auto eol=lf`).

## Review Focus

1. **Awkward paths** — spaces, Unicode, `#`/`&`/`%` in names, case-only siblings (`README.md` vs `readme.md`): must sort stably, never collide as room IDs, and round-trip through the URL hash. → Tests in Task 2, Task 3, Task 17.
2. **Degenerate repos** — empty repo, a single root file, no folders at all: generator returns a dungeon with just the entrance; UI shows it rather than erroring. → Tests in Task 9, Task 3.
3. **Very deep nesting (≥ 2,000 levels)** — no recursion stack overflow; every tree walk is iterative. → Test in Task 7.
4. **One folder with 10,000 direct files** — interior caps at 48 chambers, the rest on the archive shelf, generates < 20 ms. → Test in Task 10.
5. **GitHub refs with slashes and URL variants** (`feature/x`, trailing `.git`, `/tree/<ref>/sub/path`, `www.`): parsed correctly or rejected with a clear message. → Tests in Task 4.

## Milestone checkpoints

At the end of each milestone (M0–M5): run `npm run lint && npm run typecheck && npm test && npm run build`, start the dev server, screenshot the app with Playwright or the browser pane, show the owner the output and the diff summary, and **wait for go-ahead** before the next milestone.

## File map

```
.github/workflows/ci.yml        lint, typecheck, test, build; deploy job (M5)
index.html                      app shell + CSP meta
src/main.ts                     wiring: UI ↔ worker ↔ renderer
src/core/types.ts               shared types (FileNode, FileTree, SourceRef, Room, Dungeon, …)
src/core/rng.ts                 fnv1a, mulberry32, deriveRng, helpers
src/core/paths.ts               comparePaths, dirname, basename, ext
src/scanner/normalize.ts        RawEntry[] → FileTree
src/scanner/github.ts           parseGithubInput, resolveAndFetchTree, fetchRaw
src/scanner/local.ts            directory handle / FileList / drop → RawEntry[] + file refs
src/scanner/contentScan.ts      scanText, isBinary, selectScanTargets
src/generator/folders.ts        buildFolderTree (iterative), labyrinth collapse
src/generator/cap.ts            capRooms
src/generator/place.ts          placeRooms, routeCorridor
src/generator/generate.ts       generate(), GENERATOR_VERSION, DEFAULT_OPTIONS
src/generator/interior.ts       generateRoomInterior, generateFileChamber
src/signals/signals.ts          computeFeatures, explainFeature, isTestFile, hasMatchingTest
src/outline/outline.ts          langFromExt, extractSymbols
src/outline/patterns.ts         per-language regex tables
src/link/link.ts                encodeLink, decodeLink
src/worker/protocol.ts          typed request/response/progress messages
src/worker/worker.ts            worker entry
src/worker/client.ts            promise wrapper used by main thread
src/render/raster.ts            rasterize(dungeon|interior) → TileGrid (pure)
src/render/camera.ts            Camera
src/render/palette.ts           themes (default, high-contrast)
src/render/glyphs.ts            draw functions per entity kind
src/render/renderer.ts          chunk cache, frame draw, fog layer
src/render/minimap.ts           minimap drawing
src/ui/home.ts                  source input, drop zone, privacy line, progress, errors
src/ui/explorer.ts              level state machine, movement, jump, keyboard
src/ui/search.ts                fuzzyRank (pure) + search overlay
src/ui/panels.ts                details, code view, legend, breadcrumb, a11y list
src/ui/fog.ts                   explored set + localStorage persistence
src/ui/share.ts                 share button, snapshot export
src/styles.css
tests/…                         mirrors src/; fixtures in tests/fixtures/
tests/helpers/synthTree.ts      makeSyntheticTree(fileCount, seed)
e2e/smoke.spec.ts               Playwright smoke test
docs/research.md
README.md
```

---

## M0 — Setup

### Task 1: Scaffold, tooling, CI, research notes

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `eslint.config.js`, `.prettierrc`, `.gitignore`, `.gitattributes`, `index.html`, `src/main.ts`, `src/styles.css`, `.github/workflows/ci.yml`, `README.md`, `docs/research.md`, `tests/sanity.test.ts`, `playwright.config.ts`

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `preview`, `test`, `test:watch`, `lint`, `typecheck`, `format`, `e2e`.

- [ ] **Step 1:** `npm init -y`; install dev deps at current latest: `typescript vite vitest eslint @eslint/js typescript-eslint prettier @playwright/test`. Set `"type": "module"`, `"private": true`, `"engines": {"node": ">=22"}`. Check current Vite/Vitest config syntax with Context7 first.
- [ ] **Step 2:** `tsconfig.json`: `strict`, `noUncheckedIndexedAccess`, `target ES2022`, `lib ["ES2022","DOM","DOM.Iterable","WebWorker"]`, `moduleResolution "bundler"`. `vite.config.ts` with `base: "./"` (works on GitHub Pages subpaths) and `worker: { format: "es" }`.
- [ ] **Step 3:** `eslint.config.js`: recommended + typescript-eslint recommended; for the deterministic folders listed in Global Constraints add `no-restricted-properties` for `Math.random`, `Date.now`, `String.prototype.localeCompare` (via `no-restricted-syntax` selector `CallExpression[callee.property.name='localeCompare']`), and `Intl.Collator`.
- [ ] **Step 4:** Write `tests/sanity.test.ts` asserting `1 + 1 === 2`; run `npm test` → PASS. Add a throwaway `Math.random()` in a file under `src/core/`; run `npm run lint` → FAIL with the restricted-property message; delete it.
- [ ] **Step 5:** `index.html` with `<main id="app">`, CSP meta: `default-src 'self'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:`. `src/main.ts` renders the title "Liquador's Code Explorer". `npm run build` → succeeds, `dist/index.html` exists.
- [ ] **Step 6:** `.github/workflows/ci.yml`: on push/PR, Node 24, `npm ci`, lint, typecheck, test, build.
- [ ] **Step 7:** `README.md` skeleton: one-paragraph pitch, Privacy section (local folders never uploaded; only GitHub hosts contacted), Development commands, Known limitations (copy §13 bullets).
- [ ] **Step 8:** `docs/research.md`: short notes (no copied code or assets) on how CodeCity, Repos & Dungeons (local reference clone, MIT), and the filesystem dungeon games map folders to space; what LCE borrows (room cap ~400, sqrt sizing, folding small folders, overview/zoom levels) and where it differs (browser-only, player-driven, shareable seeds, three-level drill-down, signals from content). Note the license of each project looked at.
- [ ] **Step 9:** Run `npm run lint && npm run typecheck && npm test && npm run build` → all pass. Commit: `chore: scaffold LCE (vite, vitest, eslint, ci)`.
- [ ] **Checkpoint M0.**

---

## M1 — Scanner

### Task 2: Core types, RNG, path utilities

**Files:**
- Create: `src/core/types.ts`, `src/core/rng.ts`, `src/core/paths.ts`
- Test: `tests/core/rng.test.ts`, `tests/core/paths.test.ts`

**Interfaces:**
- Produces:
  - Types from spec §4.2 (`FileNode`, `FileTree`, `SourceRef`, `Room`, `Dungeon`) plus
    `RawEntry = { path: string; kind: "file" | "dir" | "link"; size: number; modified?: number }`,
    `Rect = { x: number; y: number; w: number; h: number }`.
  - `fnv1a(s: string): number` (uint32), `mulberry32(seed: number): () => number` (returns [0,1)),
    `deriveRng(seed: string, label: string): Rng` where
    `Rng = { next(): number; int(minIncl: number, maxIncl: number): number; pick<T>(xs: readonly T[]): T; shuffle<T>(xs: readonly T[]): T[] }` (shuffle returns a copy, Fisher–Yates).
  - `comparePaths(a: string, b: string): number` (code-unit `<`/`>`), `dirname(p)`, `basename(p)`, `extOf(p): string` (lowercase, no dot; `""` for none and for dotfiles like `.gitignore`).

- [ ] **Step 1: Write failing tests**

```ts
test("fnv1a known vectors", () => {
  expect(fnv1a("")).toBe(0x811c9dc5);
  expect(fnv1a("a")).toBe(0xe40c292c);
});
test("mulberry32 is deterministic and in [0,1)", () => {
  const a = mulberry32(42), b = mulberry32(42);
  const xs = Array.from({ length: 1000 }, () => a());
  expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
  expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
});
test("deriveRng streams differ by label and are stable", () => {
  expect(deriveRng("s", "a").next()).toBe(deriveRng("s", "a").next());
  expect(deriveRng("s", "a").next()).not.toBe(deriveRng("s", "b").next());
});
test("rng.int is inclusive and shuffle does not mutate", () => { /* 10k draws of int(1,3) hit 1,2,3 only; shuffle(input) leaves input unchanged */ });
test("comparePaths is code-unit order, not locale", () => {
  expect(["b", "B", "a", "é", "A"].sort(comparePaths)).toEqual(["A", "B", "a", "b", "é"]);
  expect(comparePaths("README.md", "readme.md")).not.toBe(0);
});
test("extOf", () => {
  expect(extOf("src/A.TS")).toBe("ts");
  expect(extOf(".gitignore")).toBe("");
  expect(extOf("Makefile")).toBe("");
  expect(extOf("a/b.tar.gz")).toBe("gz");
});
```

- [ ] **Step 2:** `npx vitest run tests/core` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three files. Comment what mulberry32 and FNV-1a are in two lines each.
- [ ] **Step 4:** `npx vitest run tests/core` → PASS.
- [ ] **Step 5:** Commit `feat(core): seeded rng, path utils, shared types`.

### Task 3: Normalize raw entries into a FileTree (+ fixture repo)

**Files:**
- Create: `src/scanner/normalize.ts`, `tests/fixtures/sample-repo/**` (≈25 files: `src/` with nested folders, `tests/`, `docs/`, `node_modules/left-pad/index.js`, a file with TODO/FIXME lines, one binary `.png`, an empty folder kept via `.gitkeep`, a file named `weird #&% name.ts`)
- Test: `tests/scanner/normalize.test.ts`

**Interfaces:**
- Consumes: `RawEntry`, `FileTree`, `SourceRef`, `comparePaths`, `extOf` (Task 2).
- Produces: `normalize(entries: readonly RawEntry[], source: SourceRef, truncated?: boolean): FileTree`; also `fixtureEntries(): RawEntry[]` in `tests/helpers/fixture.ts` (reads `tests/fixtures/sample-repo` with Node `fs`, used by later tests).

- [ ] **Step 1: Write failing tests**
  - `converts backslashes and strips leading ./ and /`: input `".\\src\\a.ts"` → path `"src/a.ts"`.
  - `adds missing parent dirs`: entries `[{path:"a/b/c.ts",kind:"file"}]` → nodes include dirs `"a"`, `"a/b"`.
  - `dedupes and sorts with comparePaths`: shuffled duplicate input → output paths equal sorted unique list.
  - `dirs have size 0; ext computed; modified preserved only when given`.
  - `empty input → empty nodes, no throw`; `single root file → one node`.
  - `case-only siblings both kept`: `README.md` and `readme.md` → 2 nodes.
  - `fixture snapshot`: `normalize(fixtureEntries(), local)` node count and first/last paths match expected literals.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(scanner): normalize entries to FileTree with fixture repo`.

### Task 4: GitHub source

**Files:**
- Create: `src/scanner/github.ts`, `tests/fixtures/github/{repo.json,commit.json,tree.json,tree-truncated.json}` (hand-trimmed real-shaped responses)
- Test: `tests/scanner/github.test.ts`

**Interfaces:**
- Consumes: `normalize`, `FileTree`.
- Produces:
  - `parseGithubInput(input: string): { owner: string; repo: string; ref?: string } | { error: string }`
  - `class GithubError extends Error { code: "not_found" | "rate_limited" | "network" | "bad_response"; resetAt?: number }`
  - `loadGithubTree(input: { owner: string; repo: string; ref?: string }, fetchFn?: typeof fetch): Promise<FileTree>` — no ref ⇒ `GET /repos/{o}/{r}` for `default_branch`; then `GET /repos/{o}/{r}/commits/{ref}` (header `Accept: application/vnd.github.sha`, body is the SHA) ; then `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1`. Tree `type: "blob"|"tree"|"commit"` maps to `file|dir|link`; `truncated` passed through. `source.sha` set.
  - `fetchRaw(src: Extract<SourceRef,{kind:"github"}>, path: string, fetchFn?: typeof fetch): Promise<string>` — `https://raw.githubusercontent.com/{o}/{r}/{sha}/{encodeURI(path)}` (path segments encoded with `encodeURIComponent`).

- [ ] **Step 1: Write failing tests** (all with a fake `fetchFn` recording URLs)
  - Parse table: `"o/r"`, `"o/r@main"`, `"https://github.com/o/r"`, `"https://www.github.com/o/r.git"`, `"github.com/o/r/tree/feature/x"` → `ref "feature/x"`, `"https://github.com/o/r/tree/v1.2/src/lib"` → `ref "v1.2/src/lib"` (ambiguous slashes: the commits endpoint resolves it; on 404 retry by dropping trailing segments one at a time — test this in the load tests), `""`, `"not a url"`, `"https://gitlab.com/o/r"` → `{error}`.
  - `uses default branch when no ref; makes exactly 3 requests`.
  - `with ref makes exactly 2 requests; tree URL contains resolved sha`.
  - `ref with slashes falls back: "feature/x/src" 404 then "feature/x" 200`.
  - `maps blob/tree/commit and sets truncated`.
  - `403 with x-ratelimit-remaining: 0 → GithubError rate_limited with resetAt from x-ratelimit-reset * 1000`; `404 → not_found`; `fetch throws → network`.
  - `fetchRaw encodes "weird #&% name.ts"` → URL ends with `weird%20%23%26%25%20name.ts`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(scanner): github tree loading with sha pinning and errors`.

### Task 5: Local source

**Files:**
- Create: `src/scanner/local.ts`
- Test: `tests/scanner/local.test.ts` (fake handle objects implementing the minimal async-iterator interface; fake `File` objects via `new File([...], name, { lastModified })` — available in Node 24)

**Interfaces:**
- Produces:
  - `type LocalFiles = Map<string, File>` (path → File, for content reads)
  - `readDirectoryHandle(root: FileSystemDirectoryHandle): Promise<{ entries: RawEntry[]; files: LocalFiles }>` — iterative walk (explicit stack), records dirs and files with `size`/`lastModified`.
  - `readFileList(list: Iterable<File>): { entries: RawEntry[]; files: LocalFiles; rootName: string }` — uses `webkitRelativePath`, strips the top folder segment.
  - `readDataTransfer(dt: DataTransfer): Promise<{ entries; files; rootName }>` — prefers `item.getAsFileSystemHandle()`, falls back to `webkitGetAsEntry()`. (Browser-only; covered by the e2e smoke test, not unit tests.)

- [ ] **Step 1: Failing tests:** handle walk returns all fixture-shaped paths without the root name; `modified` equals `lastModified`; `readFileList` strips top folder; 2,000-deep fake handle chain does not throw.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(scanner): local folder reading (FS Access API + webkitdirectory)`.

### Task 6: Content scan

**Files:**
- Create: `src/scanner/contentScan.ts`
- Test: `tests/scanner/contentScan.test.ts`

**Interfaces:**
- Produces:
  - `type TodoTag = "TODO" | "FIXME" | "HACK" | "XXX"`; `type FileScan = { lines: number; todos: { line: number; tag: TodoTag }[] }`; `type ScanResults = Record<string, FileScan>`
  - `scanText(text: string): FileScan` — 1-based lines; tag must be a whole word in uppercase (`\b(TODO|FIXME|HACK|XXX)\b`), so `todos` and `TODOS` do not match.
  - `isBinary(bytes: Uint8Array): boolean` — NUL in first 8 KB.
  - `BINARY_EXTS: ReadonlySet<string>`; `isProbablyText(node: FileNode): boolean`
  - `selectScanTargets(tree: FileTree, opts: { maxFiles: number; maxBytes: number }): string[]` — text files not inside a labyrinth folder; outlined-language files first (uses `langFromExt` — import from `src/outline/outline.ts`; create that file now with just `langFromExt` and the `Lang` type if Task 16 has not run yet), then size desc, then `comparePaths`; stop at either budget.

- [ ] **Step 1: Failing tests:** `scanText("a\n// TODO x\nFIXME\ntodo")` → lines 4, todos `[{2,"TODO"},{3,"FIXME"}]`; CRLF text counts lines the same; empty string → `lines 0`; `isBinary` on PNG header bytes → true; `selectScanTargets` on fixture with `{maxFiles:3, maxBytes:1e9}` returns the expected 3 paths, never a `node_modules/` path; byte budget stops early.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(scanner): todo scanning and bounded scan selection`.
- [ ] **Checkpoint M1:** demo via a tiny temporary page listing the normalized tree of a dropped folder and of `o/r` input (that page is replaced by the real UI in M3).

---

## M2 — Generator

### Task 7: Folder tree and labyrinths

**Files:**
- Create: `src/generator/folders.ts`
- Test: `tests/generator/folders.test.ts`, `tests/helpers/synthTree.ts`

**Interfaces:**
- Produces:
  - `type FolderNode = { path: string; name: string; files: FileNode[]; children: FolderNode[]; fileCount: number; bytes: number; labyrinth: boolean }` (root has `path ""`, `name` = repo/folder name; `fileCount`/`bytes` are recursive totals; children and files sorted by `comparePaths`).
  - `DEFAULT_LABYRINTHS: readonly string[]` (§5.2 list).
  - `buildFolderTree(tree: FileTree, labyrinthNames: readonly string[], rootName: string): FolderNode` — iterative; a labyrinth folder keeps totals but has `children: []` and `files: []`.
  - `makeSyntheticTree(fileCount: number, seed: string): FileTree` (test helper) — deterministic, ~1 folder per 12 files, depth up to 8, a `node_modules` subtree of 10% of files.

- [ ] **Step 1: Failing tests:** fixture totals (root `fileCount` equals number of file nodes); `node_modules` is one labyrinth with correct totals and no children; nested labyrinth names deeper than root also collapse; 2,000-deep chain builds without throwing; empty tree → root only.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(generator): folder tree with labyrinth collapse`.

### Task 8: Room capping

**Files:**
- Create: `src/generator/cap.ts`
- Test: `tests/generator/cap.test.ts`

**Interfaces:**
- Consumes: `FolderNode`.
- Produces: `type RoomGroup = { id: string; folders: string[]; parentId?: string; kind: Room["kind"]; fileCount: number; bytes: number }`; `capRooms(root: FolderNode, maxRooms: number): RoomGroup[]` — one group per folder, root kind `"entrance"`, labyrinths kind `"labyrinth"`; then while `length > maxRooms`, merge the leaf group with lowest `(fileCount, id)` (excluding entrance) into its parent (append `folders`, add counts). Use a binary min-heap keyed `(fileCount, id)`; when a parent becomes a leaf, push it. `id` = primary folder path, `"/"` for root. Output order: `comparePaths` by id.

- [ ] **Step 1: Failing tests:** under cap → one group per folder; synthetic 100k tree with `maxRooms 400` → exactly ≤ 400 groups; every folder path from `buildFolderTree` appears in exactly one group's `folders`; entrance never merged; deterministic (two runs deep-equal); `maxRooms 1` → only entrance holding everything.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(generator): deterministic room capping`.

### Task 9: Placement, corridors, `generate()`

**Files:**
- Create: `src/generator/place.ts`, `src/generator/generate.ts`
- Test: `tests/generator/generate.test.ts`, `tests/generator/perf.test.ts`

**Interfaces:**
- Consumes: `buildFolderTree`, `capRooms`, `deriveRng`.
- Produces:
  - `GENERATOR_VERSION = 1`; `type GenOptions = { maxRooms: number; labyrinthNames: readonly string[] }`; `DEFAULT_OPTIONS: GenOptions`.
  - `placeRooms(groups: RoomGroup[], seed: string): Pick<Dungeon, "rooms" | "corridors" | "bounds">` — algorithm §5.2 steps 4–6. Spatial hash: `Map<string, true>` keyed `"x,y"` of occupied cells incl. 1-tile wall margin. Corridor routing: BFS on a grid bounded by current bbox + 8, neighbor order N,E,S,W (fixed), avoiding room cells except the two door cells.
  - `generate(tree: FileTree, seed: string, options?: Partial<GenOptions>, rootName?: string): Dungeon`

- [ ] **Step 1: Failing tests** (fixture + synthetic 2k tree):
  - `same seed ⇒ JSON.stringify equal`.
  - `different seed ⇒ different rects, same set of room ids`.
  - `no two room rects overlap (incl. 1-tile gap)`.
  - `all rooms reachable from entrance` (BFS over `rasterize`-free check: graph of doors/corridors).
  - `room sizes obey clamp; labyrinth 7×7`.
  - `bounds start at 0,0 and contain all rooms`.
  - `empty tree ⇒ only entrance room, no corridors`.
  - `adding one file in folder A does not move rooms outside A's subtree` (tests the per-label RNG streams; compare rects of rooms not in A's ancestry-subtree — allowed to differ only for rooms placed after A in BFS order that collide; assert at least 90% unchanged).
  - `perf.test.ts`: `makeSyntheticTree(100_000, "p")` → `generate` < 1500 ms (measure with `performance.now()`; test-only, so the lint ban does not apply under `tests/`).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(generator): tree-guided room placement and corridors`.

### Task 10: Interiors (room interior + file chamber)

**Files:**
- Create: `src/generator/interior.ts`
- Test: `tests/generator/interior.test.ts`

**Interfaces:**
- Consumes: `Dungeon`, `FolderNode` lookup (pass the files list), `deriveRng`.
- Produces:
  - `type RoomInterior = { roomId: string; size: { w: number; h: number }; hall: Rect; chambers: { path: string; rect: Rect; door: { x: number; y: number } }[]; shelf: string[]; exits: { roomId: string; x: number; y: number; up: boolean }[] }`
  - `generateRoomInterior(room: Room, files: readonly FileNode[], childRoomIds: readonly string[], seed: string): RoomInterior` — ≤ 48 chambers (largest files first, ties `comparePaths`), rest → `shelf` in `comparePaths` order; chambers placed around the hall on alternating sides; chamber side `clamp(3, 7, 3 + floor(log2(1 + size/1024)))`.
  - `type FileChamber = { path: string; size: { w: number; h: number }; chests: { name: string; kind: SymbolKind; line: number; x: number; y: number }[]; traps: { line: number; tag: TodoTag; x: number; y: number }[]; lectern: { x: number; y: number }; door: { x: number; y: number } }`
  - `generateFileChamber(path: string, lines: number, symbols: readonly OutlineSymbol[], todos: FileScan["todos"], seed: string): FileChamber` — `SymbolKind`/`OutlineSymbol` come from Task 16; define them now in `src/outline/outline.ts` (types only) if not present.

- [ ] **Step 1: Failing tests:** determinism for both; 10,000-file folder → 48 chambers, 9,952 shelf, < 20 ms; chambers don't overlap hall or each other; chests in line order along walls and all inside rect; traps ≤ chamber floor cells (if more TODOs than cells, extra traps merge — `traps.length ≤ floorCells`); zero symbols → zero chests.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(generator): lazy room interiors and file chambers`.
- [ ] **Checkpoint M2:** print an ASCII render of the fixture dungeon in a test log (via a tiny `tests/helpers/ascii.ts`) and show it.

---

## M3 — Renderer and UI (first walkable prototype)

### Task 11: Worker protocol and home screen

**Files:**
- Create: `src/worker/protocol.ts`, `src/worker/worker.ts`, `src/worker/client.ts`, `src/ui/home.ts`; modify `src/main.ts`, `src/styles.css`
- Test: `tests/worker/protocol.test.ts` (handler logic is exported as `handle(req, ctx)` and tested without a real Worker)

**Interfaces:**
- Produces:
  - `type Req = { id: number } & ({ type: "loadGithub"; input: string } | { type: "loadLocal"; entries: RawEntry[]; files: [string, File][]; rootName: string } | { type: "generate"; seed: string; options?: Partial<GenOptions> } | { type: "roomInterior"; roomId: string } | { type: "fileChamber"; path: string } | { type: "scan"; maxFiles: number; maxBytes: number } | { type: "cancel"; target: number })`
  - `type Res = { id: number } & ({ type: "ok"; data: unknown } | { type: "error"; code: string; message: string; resetAt?: number } | { type: "progress"; stage: "resolve" | "tree" | "build" | "scan"; done?: number; total?: number } | { type: "scanUpdate"; results: ScanResults })`
  - `WorkerClient` with `load(...)`, `generate(seed, options)`, `roomInterior(id)`, `fileChamber(path) → { chamber, text }`, `scan(...)`, `onProgress(cb)`, `onScanUpdate(cb)`.
  - Worker holds the current `FileTree`, `LocalFiles` or GitHub `SourceRef`, `Dungeon`, `ScanResults`, and a text cache (LRU 50 files).
  - `home.ts`: text input + "Explore" button, "Choose folder" button (`showDirectoryPicker` or hidden `<input webkitdirectory>`), full-page drop zone, the exact privacy line, staged progress text, error box.

- [ ] **Step 1: Failing tests:** `handle` for `loadLocal` + `generate` on fixture returns a dungeon equal to calling `generate` directly; `fileChamber` on unknown path → error code `not_found`; GitHub `rate_limited` error is passed through with `resetAt`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Manual check: `npm run dev`, choose `tests/fixtures/sample-repo` → console logs room count. Commit `feat(app): worker protocol and home screen`.

### Task 12: Rasterizer, camera, renderer

**Files:**
- Create: `src/render/raster.ts`, `src/render/camera.ts`, `src/render/palette.ts`, `src/render/glyphs.ts`, `src/render/renderer.ts`
- Test: `tests/render/raster.test.ts`, `tests/render/camera.test.ts`

**Interfaces:**
- Produces:
  - `enum Tile { Void = 0, Floor = 1, Wall = 2, Door = 3, Corridor = 4, Shelf = 5 }`; `type TileGrid = { w: number; h: number; cells: Uint8Array; roomAt: Int32Array /* index into rooms or -1 */ }`
  - `rasterizeDungeon(d: Dungeon): TileGrid`, `rasterizeInterior(i: RoomInterior): TileGrid`, `rasterizeChamber(c: FileChamber): TileGrid`; `isWalkable(t: Tile): boolean`.
  - `class Camera { x; y; zoom; constructor(viewW, viewH); worldToScreen(wx, wy); screenToWorld(sx, sy); zoomAt(sx, sy, factor); clampZoom(min=0.25, max=4) }`
  - `type Theme = { void; floor; wall; door; corridor; text; accent; boss; trap; monster; chest; ghost; glow; fog }` (CSS color strings); `THEMES: { default: Theme; highContrast: Theme }`.
  - `class Renderer { constructor(canvas: HTMLCanvasElement); setScene(grid: TileGrid, entities: Entity[], labels: Label[]); setPlayer(x, y); setFog(mask: Uint8Array | null); setTheme(t); frame() }` — 16 px tiles, DPR-aware, 32×32-tile chunk cache to `OffscreenCanvas` (fallback `HTMLCanvasElement`), draws only visible chunks; `type Entity = { kind: "boss"|"trap"|"monster"|"chest"|"ghost"|"glow"|"lectern"|"labyrinth"|"exit"; x; y; tier?: 1|2|3 }`.

- [ ] **Step 1: Failing tests:** fixture dungeon raster — every room rect interior is `Floor`, its border is `Wall` except door cells which are `Door`; corridor cells `Corridor`; from the entrance's center a flood fill over walkable cells reaches every room's center; `camera.screenToWorld(worldToScreen(p)) ≈ p` at zoom 0.5/1/3; `zoomAt` keeps the point under the cursor fixed.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Manual: fixture dungeon draws; pan/zoom smooth. Commit `feat(render): rasterizer, camera, chunked canvas renderer`.

### Task 13: Explorer — movement, levels, jump, search

**Files:**
- Create: `src/ui/explorer.ts`, `src/ui/search.ts`
- Test: `tests/ui/search.test.ts`, `tests/ui/explorer.test.ts` (state machine is pure: `step(state, action) → state`)

**Interfaces:**
- Produces:
  - `type Level = { kind: "overview" } | { kind: "room"; roomId: string } | { kind: "file"; roomId: string; path: string }`
  - `type ExplorerState = { level: Level; player: { x: number; y: number }; grid: TileGrid; stack: { level: Level; player: { x; y } }[] }`
  - `type Action = { type: "move"; dx: -1|0|1; dy: -1|0|1 } | { type: "up" } | { type: "jump"; target: Level }`
  - `step(state, action, scene: SceneLookup): { state: ExplorerState; effects: Effect[] }` where `Effect = { type: "enterRoom"; roomId } | { type: "enterFile"; path } | { type: "select"; path } | { type: "openCode"; path; line }` and `SceneLookup` resolves door/chamber/chest at a cell.
  - `fuzzyRank(query: string, paths: readonly string[], limit = 20): { path: string; score: number }[]` — subsequence match, bonus for basename and consecutive chars, ties `comparePaths`.
  - Keyboard map per spec §7 (`WASD`/arrows, `Esc`/`Backspace`, `/`, `+`/`-`, `M`, `L`, `F`, `?`); click → `jump`; holding a key repeats at 12 steps/s.

- [ ] **Step 1: Failing tests:** move into wall → unchanged; move onto overview door → effect `enterRoom`; `up` from file → room with previous player position restored; `jump` to file pushes stack; `fuzzyRank("gen", [...])` ranks `src/generator/generate.ts` above `src/agent/engine.ts`; empty query returns `[]`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `feat(ui): explorer state machine, keyboard, click-jump, search`.

### Task 14: Panels, minimap, accessibility list, e2e smoke

**Files:**
- Create: `src/ui/panels.ts`, `src/render/minimap.ts`, `e2e/smoke.spec.ts`, `playwright.config.ts` (webServer: `npm run dev`)
- Modify: `src/main.ts`, `src/styles.css`

**Interfaces:**
- Produces: `Panels` with `showDetails(node | room, features?)`, `showCode(path, text, line?)` (line numbers, scroll-to-line, plain text via `textContent`, never `innerHTML`), `setBreadcrumb(level)`, `setLegend(entries)`, `setA11yList(items: { label: string; action: () => void }[])` (Tab-navigable buttons + `aria-live="polite"` announcer); `drawMinimap(ctx, grid, player, fogMask?)`.
- Test hook: `window.__lceLoadFixture?.(entries)` only when `import.meta.env.DEV`.

- [ ] **Step 1: Write e2e smoke test:** load app → call `__lceLoadFixture` with fixture entries → canvas present → press `ArrowRight` ×5 → breadcrumb text starts with the root name → enter first room via the a11y list button → breadcrumb has 2 segments → screenshot `e2e/__screens__/m3.png`.
- [ ] **Step 2:** `npx playwright install chromium` (first time), `npm run e2e` → FAIL. **Step 3:** Implement panels/minimap/wiring. **Step 4:** `npm run e2e` → PASS.
- [ ] **Step 5:** Commit `feat(ui): panels, code view, minimap, a11y list, e2e smoke`.
- [ ] **Checkpoint M3 (first prototype):** walk the fixture and a real public repo (e.g. `vitejs/vite`), show screenshots.

---

## M4 — The three twists

### Task 15: Signals

**Files:**
- Create: `src/signals/signals.ts`
- Test: `tests/signals/signals.test.ts`

**Interfaces:**
- Consumes: `FileTree`, `ScanResults`, `langFromExt`.
- Produces:
  - `type Feature = { kind: "boss"; tier: 1|2|3 } | { kind: "trap"; count: number } | { kind: "monster" } | { kind: "glow" } | { kind: "cobweb" } | { kind: "labyrinth"; fileCount: number; bytes: number }`
  - `computeFeatures(tree: FileTree, scan: ScanResults, now: number): Record<string, Feature[]>` (keyed by file path; `now` is passed in so the module stays deterministic) and `roomNotes(tree): string[]` (e.g. `"no tests found"`).
  - `isTestFile(path: string): boolean`, `hasMatchingTest(path: string, testBaseNames: ReadonlySet<string>): boolean`, `explainFeature(f: Feature, node: FileNode): string`.

- [ ] **Step 1: Failing tests:** boss tiers on 1,000 synthetic text files → 10 tier-1, 40 tier-2, 50 tier-3; binary files never bosses; trap counts from scan; `isTestFile` table (`a.test.ts`, `a.spec.js`, `test_a.py`, `a_test.py`, `a_test.go`, `ATest.java`, `ATests.cs`, `tests/x.ts`, `__tests__/x.js` → true; `contest.ts`, `latest.md` → false); `src/a.ts` with `tests/a.test.ts` → no monster; repo with zero tests → no monsters + note; glow/cobweb only when `modified` present; github tree → none of glow/cobweb; `explainFeature` returns non-empty for each kind.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Wire features into entities on overview (room badges: counts), interior (glyph per chamber), chamber (traps). Commit `feat(signals): bosses, traps, monsters, age signals`.

### Task 16: Outline extraction (chests)

**Files:**
- Create/complete: `src/outline/outline.ts`, `src/outline/patterns.ts`
- Test: `tests/outline/outline.test.ts`, `tests/fixtures/outline/*.{ts,py,c,cpp,cs,java,go,rs}`

**Interfaces:**
- Produces: `type Lang = "js" | "py" | "c" | "cpp" | "cs" | "java" | "go" | "rust"`; `langFromExt(ext: string): Lang | null` (ts/tsx/js/jsx/mjs/cjs → js; h → c; hpp/cc/cxx → cpp); `type SymbolKind = "function" | "class" | "section"`; `type OutlineSymbol = { kind: SymbolKind; name: string; line: number }`; `extractSymbols(text: string, lang: Lang | null, ext: string): OutlineSymbol[]` — strips block/line comments and string contents (same length, newlines kept) before matching; Markdown headings for `md`; otherwise `section` every 100 lines.

- [ ] **Step 1: Failing tests:** one fixture per language with known expected `[name, line]` lists covering: declarations, arrow functions assigned to `const`, class methods, `async`/`export`/generic signatures, Python `def`/`class` incl. decorators, Go methods with receivers, Rust `fn`/`impl`/`struct`/`trait`. False-positive guards: `if (x) {`, `while (`, `return foo(`, a function inside a comment or string → not reported.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(outline): regex outline extraction for chests`.

### Task 17: Shareable links

**Files:**
- Create: `src/link/link.ts`, `src/ui/share.ts` (share button + local-folder explanation; export comes in Task 21)
- Test: `tests/link/link.test.ts`

**Interfaces:**
- Produces: `type LinkState = { src: { kind: "gh"; owner: string; repo: string; sha: string } | { kind: "local" }; seed: string; fog: boolean; gv: number; rooms?: number; lab?: string[] }`; `encodeLink(s: LinkState): string` (returns `"#…"`, keys in fixed order `src, seed, fog, gv, rooms, lab`, values `encodeURIComponent`); `decodeLink(hash: string): LinkState | { error: string }`; `defaultSeed(n: number): string` (`word-number` from a fixed 64-word list, `n` supplied by caller from `Date.now()` in UI code).
- Behaviors: on load, a valid hash triggers `loadGithub` with the SHA and the given seed; `gv !== GENERATOR_VERSION` shows the notice from spec §5.1; `src=local` shows "Drop the folder this link was made from".

- [ ] **Step 1: Failing tests:** round-trip for gh and local, seeds containing `#&% é`; `lab` round-trips with commas in names escaped; missing `seed` → error; `sha` not 40 hex → error; unknown keys ignored; `fog=0/1` only.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Wire: URL updates via `history.replaceState` on seed/fog change; reroll button. Commit `feat(link): shareable seed links`.

### Task 18: Fog of war

**Files:**
- Create: `src/ui/fog.ts`
- Test: `tests/ui/fog.test.ts`

**Interfaces:**
- Produces: `class Explored { constructor(key: string, storage?: Storage | null); has(id); add(id); percent(total: number): number; reset() }` (persists as JSON array; every storage call in try/catch); `explorationKey(src, seed): string` (`lce:explored:<gh:o/r@sha | local:name>:<seed>`); `revealMask(grid, explored, player, radius = 6): Uint8Array`.
- Behavior: fog off by default; `F` and toolbar toggle update link `fog`; entering/jumping reveals; "explored N%" counter; "reset exploration" button; minimap respects mask.

- [ ] **Step 1: Failing tests:** add/has/percent; persistence round-trip with a fake `Storage`; throwing storage → still works in memory; mask hides unexplored rooms, shows cells within radius 6 of player.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Extend e2e: press `F`, URL contains `fog=1`, screenshot. Commit `feat(fog): toggleable fog of war with saved progress`.

### Task 19: Content scanning in the app

**Files:**
- Modify: `src/worker/worker.ts`, `src/ui/home.ts`, `src/main.ts`
- Test: extend `tests/worker/protocol.test.ts`

**Interfaces:**
- Consumes: `scanText`, `isBinary`, `selectScanTargets`, `fetchRaw`, `computeFeatures`.
- Behavior: local → after dungeon builds, scan all text files ≤ 2 MB in batches of 50, emit `scanUpdate` per batch; GitHub → show "Scan up to 300 files (~X MB) for TODOs?" with Scan / Not now; concurrency 6; cancellable; progress "Scanning N/M files". Layout never changes (assert in test: dungeon JSON before and after scan identical).

- [ ] **Step 1: Failing tests:** local fixture scan yields TODO results for the known file and skips the PNG; GitHub scan with fake fetch requests at most `maxFiles` URLs and never more than 6 in flight; cancel stops further requests; dungeon unchanged.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat(scan): progressive content scanning for local and github`.
- [ ] **Checkpoint M4.**

---

## M5 — Polish and ship

### Task 20: Loading, errors, privacy, accessibility pass

**Files:** modify `src/ui/home.ts`, `src/ui/panels.ts`, `src/render/palette.ts`, `src/styles.css`, `index.html`
**Test:** `tests/render/palette.test.ts`, extend `e2e/smoke.spec.ts`

- [ ] **Step 1: Failing tests:** contrast ratio (WCAG formula, small helper in the test) of `text` on `floor`, `void`, and panel background ≥ 4.5 in both themes; e2e: entering `nope/nope` with a mocked 404 route shows "Repository not found or private"; mocked 403 rate-limit shows the reset time and the "drop a local clone" hint; truncated tree shows the banner.
- [ ] **Step 2–4:** FAIL → implement → PASS. Also: `prefers-reduced-motion` disables glow pulsing and smooth camera; visible focus rings; `?` help overlay lists all keys.
- [ ] **Step 5:** Commit `feat(ui): error states, contrast, reduced motion, help`.

### Task 21: Snapshot export

**Files:** modify `src/ui/share.ts`; create `src/ui/snapshot.ts`
**Test:** `tests/ui/snapshot.test.ts`

**Interfaces:** `buildSnapshotData(tree: FileTree, seed: string, scan: ScanResults, includeText: Record<string,string> | null): string` (JSON); export writes one `.html` = built `index.html` with inlined JS/CSS (fetched from the running app's own assets) plus `<script type="application/json" id="lce-snapshot">`; on load, `main.ts` checks for that element and boots from it.

- [ ] **Step 1: Failing tests:** snapshot data round-trips and regenerates an identical dungeon; without `includeText` no file text is present; the JSON is safely embeddable (`</script>` escaped as `<\/script>`).
- [ ] **Step 2–4:** FAIL → implement → PASS; manual: export fixture, open the file from disk, walk it.
- [ ] **Step 5:** Commit `feat(share): self-contained snapshot export`.

### Task 22: README, GIF, deploy

**Files:** `README.md`, `.github/workflows/ci.yml` (add `deploy` job using `actions/upload-pages-artifact` + `actions/deploy-pages` on `main`), `docs/media/demo.gif`

- [ ] **Step 1:** Record the GIF with Playwright screenshots stitched (dev-only script `scripts/record-gif.mjs` using a dev dependency chosen at that time, or a manual screen capture — ask the owner which).
- [ ] **Step 2:** README: idea, GIF, how to use (GitHub URL / drop folder / share / fog), privacy, limitations, development, architecture diagram from spec §4, license.
- [ ] **Step 3:** Owner creates the GitHub repo and enables Pages (Settings → Pages → GitHub Actions); push; confirm the deploy job succeeds and the hosted URL loads a public repo.
- [ ] **Step 4:** Definition-of-done walk-through (spec §1), each item checked in the hosted app, screenshots attached.
- [ ] **Step 5:** Commit `docs: README with demo; ci: deploy to GitHub Pages`.
- [ ] **Checkpoint M5.**
