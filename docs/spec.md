# Liquador's Code Explorer (LCE) — Design Spec

Status: draft for review · Date: 2026-11-12

## 1. Purpose and success criteria

LCE is a browser-only code explorer. Give it a public GitHub repository URL or drop a local
folder onto the page, and it turns the repository into an explorable dungeon. The goal is
understanding a codebase: where things are, what is big, risky, or untouched. The dungeon is
the interface; game-like touches exist to serve that understanding.

**Primary user:** the author, as a daily tool for getting oriented in unfamiliar codebases.
When accuracy/navigation speed and visual polish compete, accuracy and speed win.

**Definition of done (v1):**

- Open the hosted link, paste a public GitHub URL, and get a dungeon within a few seconds, no install.
- Drop a local folder and explore it with nothing leaving the browser.
- Share a link and the recipient sees the identical dungeon.
- The fog toggle works and its state is in the link.
- Tests pass, CI is green, the README explains the idea with a demo GIF, and the code is clean
  enough for a portfolio.

**Out of scope for v1:** combat, multiplayer, accounts, any backend, real parsers/ASTs/import
graphs, 3D, git history (Tier 2), and GitHub authentication tokens.

## 2. Hard requirements

| Requirement | How it is met |
|---|---|
| No install, no backend | Static site built by Vite, hosted on GitHub Pages. |
| Private by default | Local folders are read with browser APIs only. No analytics, no third-party requests. A CSP meta tag limits `connect-src` to `api.github.com` and `raw.githubusercontent.com`. |
| Deterministic | Seeded PRNG (mulberry32) with per-purpose derived streams; code-unit path sorting; no `Math.random()`, no filesystem order, no locale-dependent comparison anywhere in generator/signals/outline. |
| Fast on big repos | Overview capped at ~400 rooms; interiors generated lazily; heavy work in a Web Worker; 100k-file generation < 1.5 s (tested). |

## 3. The dungeon model (three levels)

1. **Level 1 — Overview map.** Folders (or merged groups of small folders) are rooms joined by
   doors and corridors. The repo root is the entrance. Dependency/build folders are sealed
   "labyrinth" rooms.
2. **Level 2 — Room interior.** Entering a folder room shows its files as side chambers around
   the room. Large files are boss chambers. Above ~48 files, the smallest go on an "archive
   shelf" list (still searchable and openable).
3. **Level 3 — File chamber.** Chests are functions/classes (from the outline extractor), traps
   sit at TODO/FIXME lines, and a lectern opens the code view.

Movement is **hybrid**: walk a character with WASD/arrows (doors move you between levels), or
click/search to jump anywhere instantly.

## 4. Architecture

One-way data flow; every box except Renderer/UI is a pure, independently tested module.

```
Source ─► Scanner ─► FileTree ─► Generator(tree, seed, opts) ─► Dungeon (overview)
           (worker)                (worker, pure)                   │
                                   generateInterior(dungeon, roomId, seed) ─► Interior
          ScanResults ─► Signals(tree, scan, dungeon) ─► Features (bosses, traps, monsters…)
          fileText ─► Outline(text, lang) ─► Symbols ─► chests (lazy, on entering a chamber)
                                                                    ▼
                                             Renderer + UI (main thread, Canvas 2D)
```

### 4.1 Modules (`src/`)

- **`core/`** — shared types (`FileNode`, `FileTree`, `Dungeon`, …), `mulberry32`, string
  hashing (FNV-1a 32-bit), `deriveRng(seed, label)`, `comparePaths` (code-unit order).
- **`scanner/`**
  - `githubSource`: parses input (`https://github.com/o/r`, `.../tree/<ref>`, `o/r`, `o/r@ref`),
    resolves the ref to a commit SHA (`GET /repos/{o}/{r}` for default branch if needed, then
    `GET /repos/{o}/{r}/commits/{ref}`), fetches the tree with a single
    `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1`. Content scan fetches files from
    `raw.githubusercontent.com/{o}/{r}/{sha}/{path}` (not counted against the REST API limit).
  - `localSource`: File System Access API (`showDirectoryPicker`, directory drag-and-drop via
    `getAsFileSystemHandle`) with `webkitdirectory` input / `webkitGetAsEntry` as fallback.
  - `normalize`: converts either source to a `FileTree` — forward slashes, no leading `./`,
    sorted by `comparePaths`, empty folders kept, symlinks/submodules recorded as leaf nodes.
  - `contentScan`: reads text files and produces `ScanResults` (TODO markers with line numbers,
    line counts). Binary detection by extension list + NUL-byte sniff of the first 8 KB.
- **`generator/`** — `generate(tree, seed, options) → Dungeon` and
  `generateInterior(dungeon, tree, roomId, seed, symbols?) → Interior`. Pure, no I/O, no DOM.
- **`signals/`** — pure rules mapping `FileTree` + `ScanResults` to `Feature`s attached to rooms
  and chambers. Placement uses `deriveRng(seed, "feature:" + path)`, so features never alter
  the layout.
- **`outline/`** — `extractSymbols(text, lang) → Symbol[]` (`{kind, name, line}`) using
  per-language regex tables. Languages in v1: JS/TS (incl. JSX/TSX), Python, C, C++, C#, Java,
  Go, Rust. Fallback for other text files: Markdown headings, or fixed-size "sections".
- **`link/`** — encode/decode the URL hash.
- **`worker/`** — a single Web Worker hosting scanner (GitHub fetches + local content reads),
  generator, signals, and outline. Message protocol is typed; progress events stream back.
- **`render/`** — camera, chunked tile cache, glyph drawing, fog layer, minimap drawing.
- **`ui/`** — input handling, player movement, panels, search, toolbar, accessibility list.
- **`main.ts`** — wires UI ↔ worker ↔ renderer.

### 4.2 Core data types (sketch)

```ts
type FileNode = {
  path: string;            // "src/app/main.ts", forward slashes, no leading "./"
  type: "file" | "dir" | "link";
  size: number;            // bytes; 0 for dirs
  modified?: number;       // ms epoch; local sources only
  ext: string;             // lowercase, no dot; "" if none
};
type FileTree = { source: SourceRef; nodes: FileNode[]; truncated: boolean };

type SourceRef =
  | { kind: "github"; owner: string; repo: string; sha: string; ref?: string }
  | { kind: "local"; name: string };

type Room = {
  id: string;              // stable: derived from primary folder path
  folders: string[];       // primary folder + merged annex folders
  kind: "entrance" | "room" | "labyrinth";
  rect: { x: number; y: number; w: number; h: number };  // tile units
  parent?: string;
  doors: { x: number; y: number; to: string }[];
  fileCount: number; bytes: number;
};
type Dungeon = {
  generatorVersion: number; seed: string;
  rooms: Room[]; corridors: { from: string; to: string; tiles: [number, number][] }[];
  bounds: { w: number; h: number };
};
```

## 5. Generator

### 5.1 Determinism rules

- All randomness: `deriveRng(seed, label)` = `mulberry32(fnv1a(seed + "|" + label))`. Each
  room/step uses its own label, so changes in one subtree do not reshuffle unrelated rooms.
- Iteration always in `comparePaths` order. No `Object.keys` order reliance on non-string-safe
  keys; no `Set`/`Map` iteration of unsorted inputs; no floats in comparisons that could differ
  across engines (layout uses integer tile coordinates).
- `GENERATOR_VERSION` constant is stored in links. A link with a different version opens with
  a notice: "This link was made with an older generator; the map may differ."

### 5.2 Overview algorithm

1. **Folder tree.** Build directories with aggregate `fileCount` and `bytes` (recursive).
2. **Labyrinths.** Folders whose name matches the collapse list become a single sealed
   labyrinth room with a summary; their contents are not expanded into rooms. Default list:
   `node_modules`, `vendor`, `.git`, `dist`, `build`, `out`, `target`, `__pycache__`, `.venv`,
   `venv`, `bower_components`, `.next`, `.nuxt`, `Pods`, `third_party`. Configurable via options
   (encoded in the link only when changed from default).
3. **Room cap.** While room count > `maxRooms` (default 400): pick the leaf room with the lowest
   `(fileCount, path)` and merge it into its parent as an annex (its folders and files join the
   parent). The entrance is never merged. Every folder remains listed on exactly one room.
4. **Sizing.** Side length = `clamp(5, 15, 4 + round(sqrt(fileCount)))`, with seeded ±1 aspect
   jitter. Labyrinths are a fixed 7×7.
5. **Placement (tree-guided growth).** Entrance at the origin. Process rooms breadth-first,
   children in path order. For each child, shuffle the parent's four sides with the child's
   RNG; for each side try a short corridor offset (2–4 tiles) and slide along the side to find a
   non-overlapping spot (1-tile wall gap), using a spatial hash of occupied cells. If all sides
   fail, search outward along a square spiral from the parent until free. Connect parent and
   child with a door on each and an L-shaped corridor routed around rooms (BFS on the grid,
   ties broken deterministically).
6. **Normalize.** Translate so the minimum coordinate is (0,0); compute bounds.

### 5.3 Interiors (lazy)

`generateInterior(dungeon, tree, roomId, seed, symbols?)`:

- **Room interior (level 2):** one central hall sized to the room; up to 48 file chambers placed
  around it (largest files first, then path order), each a 3×3–7×7 chamber with a door into the
  hall; remaining files go to an archive-shelf list. Child-folder rooms appear as marked exits.
- **File chamber (level 3):** sized from line count; chests for symbols placed along walls in
  line order; trap tiles for TODO lines; a lectern near the entrance.

### 5.4 Performance

- Generation of a synthetic 100,000-file, ~8,000-folder tree completes in < 1.5 s in Node
  (Vitest perf test, generous margin noted in the test).
- Interiors generate in < 20 ms each.

## 6. Signals (repo features)

| Signal | Source | Feature | Availability |
|---|---|---|---|
| Large file | size rank in repo | Boss, 3 tiers (top 1%, top 5%, top 10% by size among text files) | All sources |
| TODO/FIXME/HACK/XXX | content scan | Trap (count per file/room) | Local: all text files. GitHub: scanned subset |
| Missing test | name matching | Monster on a source file with no matching test | All sources |
| Recently modified | `modified` (≤ 14 days) | Glow | Local only, labelled "file modified time" |
| Long untouched | `modified` (≥ 365 days) | Cobwebs | Local only, labelled as above |
| Dependency/build folder | name list | Labyrinth | All sources |

- **Test matching:** a file is a test if its path contains a `test`/`tests`/`__tests__`/`spec`
  segment or its name matches `*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`, `*_test.go`,
  `*Test.java`, `*Tests.cs`. A source file (in an outlined language, not itself a test) "has a
  test" if any test file's base name, after stripping the test affixes, equals its base name.
  Repos with zero test files show no monsters but a single room note "no tests found" on the
  entrance (to avoid flooding the map).
- **Every feature has a legend entry and a "why is this here?" line** in the details panel.

### 6.1 Content scanning budget

- **Local:** all text files ≤ 2 MB are scanned in the worker after the map appears.
- **GitHub:** after the map appears, a prompt offers "Scan up to N files (~X MB) for TODOs?"
  (default N = 300, cap 20 MB). Selection: text files in outlined languages first, then by size
  descending, ties by path. Fetches use concurrency 6 and can be cancelled. Results decorate
  the map progressively; the layout never changes.
- Entering a file chamber always fetches that single file (for chests and the code view), even
  if it was not in the scan.

## 7. Rendering and UI

- **Canvas 2D**, `devicePixelRatio`-aware, 16 px base tile. Static layers (floor, walls, doors)
  rendered into offscreen canvases per 32×32-tile chunk and cached. Each frame draws visible
  chunks, entities, the player, then the fog layer.
- **Visual style:** code-drawn tiles and glyphs (no image assets), limited palette defined in
  one `palette.ts`, with a default theme and a high-contrast theme. Text labels for rooms at
  sufficient zoom.
- **Controls:** WASD/arrows walk; entering a door changes level; `Esc`/`Backspace` goes up a
  level; click a room/chamber/chest to jump; `/` opens fuzzy path search; wheel and `+`/`-`
  zoom; drag to pan; `M` minimap, `L` legend, `F` fog, `?` help overlay.
- **Panels:** file/folder details (path, size, extension, signals with explanations), code view
  (plain text, line numbers, scroll-to-line for chests and traps; no syntax highlighting
  dependency), minimap, legend, breadcrumb (`root › src › app › main.ts`), toolbar (source
  input, seed, reroll, fog toggle, share, export).
- **Accessibility:** all actions keyboard-reachable; visible focus; an ARIA live region plus a
  list of the current level's exits and objects that mirrors the canvas and can be navigated
  with Tab; contrast ≥ 4.5:1 for text in both themes; respects `prefers-reduced-motion`.

## 8. Shareable links

- Hash format (example): `#src=gh:owner/repo@<40-char sha>&seed=ember-42&fog=1&gv=1`.
  Optional keys only when non-default: `rooms=<maxRooms>`, `lab=<comma list>`.
- A pasted branch or tag is resolved to its commit SHA before the link is written, so the link
  always reproduces the same tree.
- Seed: any string; the UI generates a readable default (`word-number`) via a seeded pick from
  the current time (the only non-deterministic input, and it is written into the link).
- **Local folders** produce `#src=local&seed=…&fog=…`. Opening such a link prompts to drop a
  folder. The share button explains links cannot carry local folders and offers **Export
  snapshot**: one self-contained `.html` file containing the viewer, the tree, the seed, and
  scan results. File contents are excluded by default (opt-in checkbox to include them).
- Malformed or unknown hashes are rejected with a clear message and fall back to the home screen.

## 9. Fog of war

- Off by default (explore mode). When on: unexplored rooms are hidden; rooms reveal on entry
  or within a sight radius of 6 tiles; jumping reveals the destination. Minimap follows fog.
- `fog=1` is stored in the link.
- The explored set is stored in `localStorage` under `lce:explored:<source>@<sha|local name>:<seed>`,
  with a "reset exploration" button and an "explored N%" counter. All storage access is wrapped
  in try/catch; the app works without it.

## 10. Loading, errors, privacy

- **Stages shown:** Resolving ref → Fetching tree → Building dungeon → Scanning N/M files.
  Cancellable. The map is usable as soon as the dungeon is built.
- **Errors (specific, with next steps):** invalid input; repo not found or private; rate limited
  (show reset time from `X-RateLimit-Reset`, suggest dropping a local clone; no token support);
  network failure; truncated tree (banner with what is missing); unreadable or binary files
  (skipped and counted); browser lacking File System Access API (silent fallback).
- **Privacy:** UI line under the drop zone: "Your folder is read in this browser and never
  uploaded." README privacy section. No analytics, no fonts/CDNs at runtime; CSP restricts
  network to the two GitHub hosts.

## 11. Testing

- **Vitest**, TDD for scanner, generator, signals, outline, and link.
- **Scanner:** fixture repo at `tests/fixtures/sample-repo`; recorded GitHub API responses
  (JSON fixtures) with a mocked `fetch`; normalization tests (sorting, Windows separators,
  empty dirs, symlinks, truncation flag); input URL parsing.
- **Generator:** same seed ⇒ identical JSON; different seed ⇒ different layout with the same
  room set; room count ≤ cap; no overlapping rooms; every room reachable from the entrance via
  doors/corridors; every folder assigned to exactly one room; perf test on a 100k-file
  synthetic tree; interior determinism.
- **Signals / outline:** table-driven per-language cases, including false-positive guards
  (e.g. `if (` is not a function, commented-out code).
- **Link:** encode/decode round-trips; malformed input rejected.
- **UI smoke:** Playwright loads the fixture via a test hook, walks, enters a room, toggles fog,
  screenshots. Used for milestone reviews.
- **CI:** GitHub Actions on push/PR: lint, typecheck, unit tests, build. Deploy job publishes
  `main` to GitHub Pages.

## 12. Stack

TypeScript (strict), Vite, Vitest, ESLint + Prettier, Playwright (dev only). **Zero runtime
dependencies.** Node 24 for development.

## 13. Known limitations (stated in the UI/README)

- No git history in v1: GitHub repos show no age signals; local age signals use file
  modified time, which is not commit time.
- "Monsters" mean missing tests by naming convention, not failing tests.
- Outline extraction is regex-based and may miss or misread unusual syntax.
- GitHub trees over ~100k entries / 7 MB are truncated by the API; the UI says so.
- Unauthenticated GitHub API limit is 60 requests/hour per IP; loading a repo costs 2–3.
