# Liquador's Code Explorer (LCE)

**Turn a code repository into an explorable dungeon.** Folders become rooms, files become chambers,
and the things that matter in a codebase (big files, TODOs, code without tests, untouched corners)
show up as bosses, traps, monsters and cobwebs. It runs entirely in your browser: no server, no
install. Its one runtime library is [three.js](https://threejs.org) (MIT), for the 3D view.

![A dungeon map of a small sample repository: rooms joined by corridors, with the legend and minimap](docs/media/overview.png)

![Demo: the home screen, a sample repo's map, walking into a room and a file chamber, fog of war, and search](docs/media/demo.gif)

The goal is **orientation**: where things are, what is big, risky, or untouched. The dungeon is the
interface; the game-like touches exist to serve that.

## Try it

- **Hosted:** not published yet. The repo is private, and GitHub Pages needs a public repo or a paid
  plan. When that changes, enable Pages (Source: GitHub Actions) and run the CI workflow by hand from
  the Actions tab; the site then lives at `https://liquador57.github.io/lce/`.
- **Locally:**

  ```sh
  npm install
  npm run dev
  ```

  then open the address Vite prints. Needs Node 22 or newer.

## How to use it

1. **Pick a repository.**
   - Paste a public GitHub repo (`owner/repo`, `owner/repo@ref`, or a full `https://github.com/...`
     URL, including `/tree/<branch>`), or
   - drop a local folder on the page (or use _Choose folder_). It is read in your browser only.
2. **Look at the overview.** Rooms are folders (small folders are merged into their parent so the map
   never has more than about 400 rooms). Dependency and build folders such as `node_modules` are
   sealed "labyrinth" rooms.
3. **Walk in.** Go through a door to a room (its files are chambers around a hall), then into a
   file chamber: chests are functions and classes, traps are TODO/FIXME lines, and the lectern opens
   the code view with line numbers.
4. **Search.** Press `/` and type part of a path to jump straight to it.
5. **Fog of war.** Press `F` to hide unexplored rooms. They reveal as you walk, and your progress is
   remembered in this browser.
6. **Share.** The _Share_ button gives a link that reproduces the same dungeon (see
   [Shareable links](#shareable-links)). _Export snapshot_ saves a single offline `.html` file.
7. **Switch the layout.** Press `V`, or use the switch at the bottom right (see [Layouts](#layouts)).
8. **Look at it in 3D.** Press `3`, or the _3D_ button at the bottom right (see [3D view](#3d-view)).

Everything on the map is also a button in the **Places** list, so the whole app works from the
keyboard or a screen reader.

### Keys

| Key                          | Does                                                   |
| ---------------------------- | ------------------------------------------------------ |
| `W` `A` `S` `D` / arrow keys | Walk (hold to keep walking)                            |
| `Enter` / `E`                | Go through a door, open a file, read code              |
| `Esc` / `Backspace`          | Go back up one level                                   |
| `/`                          | Search files and folders                               |
| `+` `=` `-`                  | Zoom in / out (the mouse wheel works too; drag to pan) |
| `M`                          | Show or hide the minimap                               |
| `L`                          | Show or hide the legend                                |
| `F`                          | Turn fog of war on or off                              |
| `V`                          | Switch layout: procedural / direct ↓ / direct →        |
| `3`                          | Switch the 3D view on or off                           |
| `0`                          | 3D view: look straight down again                      |
| `?`                          | Show or hide the help                                  |

### Layouts

Every layout draws the folder tree the same honest way: each folder's subfolders hang off one side of
its room, every folder's subtree has its own patch of the map, and the halls between them follow
two rules that always hold:

- **Halls never touch a wall.** There is at least one empty tile between a hall and every room,
  except right outside the two doors it connects.
- **Halls never cross.** Halls from the same room share one trunk and branch off it; halls from
  different rooms never meet.

| Layout                   | What it looks like                                                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Procedural** (default) | The seed picks which way each folder's subfolders branch (never back toward its parent), their order, room shapes and small gaps, so every seed gives a different, twisty map. |
| **Direct ↓**             | A tidy tree, top-down: the root at the top, subfolders in name order in a row beneath their folder. Ignores the seed.                                                          |
| **Direct →**             | The same tree left-to-right.                                                                                                                                                   |

Folders with more than 8 subfolders wrap them into several rows, so a `packages/` folder with 150
packages becomes a block instead of an endless line. Inside a folder, direct layouts also sort the file
chambers by path, and inside a file the chests line up in source order. Switching keeps your seed, fog
and explored rooms, and puts you back on the overview at the room you were in.

### 3D view

The 3D view shows the same dungeon with walls standing up off the floor. It opens looking straight
down, like the flat map, and the camera then moves freely:

| Mouse / touch                  | Does                                   |
| ------------------------------ | -------------------------------------- |
| Left-drag                      | Turn around the focus point and tilt   |
| Right-drag, or Shift+left-drag | Slide across the floor                 |
| Wheel / pinch, `+` `-`         | Zoom                                   |
| Click / double-click           | Same as on the flat map: select, go in |
| `0`                            | Look straight down again               |

Walking, fog of war, themes and the minimap work the same in both views. The choice is remembered.
Links and snapshots open in the flat view; a snapshot can still switch to 3D. Without WebGL the _3D_
button is greyed out.

## What the dungeon means

Every glyph is a **signal** computed from the file tree and, where available, file contents. The
details panel gives a "why is this here?" line for each one, and the in-app legend (`L`) lists them.

| Legend entry                          | Signal              | How it is computed                                                                                                                                                                                                                                                                         |
| ------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Large file (boss)                     | Size                | Among text files, the top 1% / 5% / 10% by size become tier 1 / 2 / 3 bosses.                                                                                                                                                                                                              |
| TODO / FIXME (trap)                   | Markers in the text | `TODO`, `FIXME`, `HACK` and `XXX`, counted by the content scan with line numbers. A trap sits on each marker line in the file chamber.                                                                                                                                                     |
| No matching test (monster)            | Test naming         | A source file (in a language LCE outlines) with no test file whose name matches it. Names count, not test results: `foo.ts` is covered by `foo.test.ts`, `foo.spec.ts`, `test_foo.py`, `foo_test.go` and similar. A repo with no tests at all gets one note instead of a monster per file. |
| Function / class (chest)              | Outline             | Regex outline of the file: JS/TS/JSX/TSX, Python, C, C++, C#, Java, Go, Rust. Other text files fall back to Markdown headings or fixed-size sections.                                                                                                                                      |
| Recently modified (glow)              | File modified time  | Modified within 14 days. **Local folders only**; it is file time, not git history.                                                                                                                                                                                                         |
| Untouched for a year (ghost, cobwebs) | File modified time  | Modified 365 or more days ago. Local folders only, same caveat.                                                                                                                                                                                                                            |
| Code view (lectern)                   | Reading             | Step on it in a file chamber to read the file's text.                                                                                                                                                                                                                                      |
| Dependency folder, sealed (labyrinth) | Folder name         | `node_modules`, `vendor`, `.git`, `dist`, `build`, `out`, `target`, `__pycache__`, `.venv`, `venv`, `bower_components`, `.next`, `.nuxt`, `Pods` and `third_party` each become one sealed 7x7 room with a summary.                                                                         |
| Exit / stairs                         | Structure           | Doors between the overview, a room and a file chamber.                                                                                                                                                                                                                                     |

## Privacy

- A **local folder is never uploaded.** It is read with browser APIs and stays on your machine. The
  home screen says so: "Your folder is read in this browser and never uploaded."
- LCE contacts only two hosts, **`api.github.com`** and **`raw.githubusercontent.com`**, and only when
  you load a **GitHub** source. A Content-Security-Policy in the production build enforces that list.
- No analytics, no tracking, no cookies, no fonts or scripts from a CDN, no tokens or accounts.
- For a GitHub repo, the file tree comes from one API call. **File contents are downloaded only after
  you click Scan** (a bounded scan, see below) or when you open a single file.
- **Snapshots are offline.** An exported `.html` file contains the viewer, the tree, the seed and scan
  results, and its own policy blocks all network access. File contents are left out unless you tick the
  box to include them.
- Fog-of-war progress and the high-contrast setting are kept in your browser's `localStorage`, and the
  app works without it.

## Shareable links

The whole state lives in the URL hash, so there is nothing to host:

```text
#src=gh:owner/repo@<40-character commit sha>&seed=opal-58&fog=1&gv=2&layout=down
```

- **`src`**: the source. A branch or tag you paste is resolved to its **commit SHA** before the link is
  written, so a link always reproduces the same tree even after the branch moves.
- **`seed`**: any string. The same tree and seed give the identical map; _Reroll_ picks a new seed.
- **`fog`**: `1` when fog of war is on.
- **`gv`**: the generator version. If a link was made by a different generator version, LCE opens it
  with a notice that the map may differ. Version 2 (layout modes) redrew every map as a tree whose
  halls never touch walls or cross, so `gv=1` links open with that notice.
- **`layout`**: `down` or `right` for the direct layouts; left out for procedural (the default).
- Optional, only when changed from the default: `rooms=<max rooms>` and `lab=<comma list of labyrinth folder names>`.
- A **local folder** cannot go in a link (`#src=local&...` only prompts you to drop the folder again).
  Use _Export snapshot_ to send someone a dungeon of a local folder.
- Malformed hashes are rejected with a clear message and fall back to the home screen.

## Architecture

One-way data flow. Every box except the renderer and UI is a pure, independently tested module, and
the heavy work runs in a Web Worker.

```text
Source ─► Scanner ─► FileTree ─► Generator(tree, seed, opts) ─► Dungeon (overview)
           (worker)                (worker, pure)                   │
                                   generateInterior(dungeon, roomId, seed) ─► Interior
          ScanResults ─► Signals(tree, scan, dungeon) ─► Features (bosses, traps, monsters…)
          fileText ─► Outline(text, lang) ─► Symbols ─► chests (lazy, on entering a chamber)
                                                                    ▼
                                             Renderer + UI (main thread, Canvas 2D)
```

| Module (`src/`) | Job                                                                                                                                                                                                                           |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `core/`         | Shared types, the seeded PRNG (mulberry32), FNV-1a hashing, `comparePaths` (code-unit order), the default labyrinth list.                                                                                                     |
| `scanner/`      | GitHub source (URL parsing, ref to SHA, tree, bounded content scan), local source (File System Access API with a `webkitdirectory` fallback), normalisation to a `FileTree`, content scan (TODO markers, line counts).        |
| `generator/`    | `generate()` builds the overview (folder tree, labyrinths, room cap, sizing, then a tree drawing with doors and halls in the chosen layout); `generateInterior()` builds a room or file chamber lazily. Pure: no I/O, no DOM. |
| `signals/`      | Rules that turn the tree and scan results into features (bosses, traps, monsters, glow, cobwebs). Features never change the layout.                                                                                           |
| `outline/`      | Regex symbol extraction per language, with guards against false positives such as commented-out code.                                                                                                                         |
| `link/`         | Encode and decode the URL hash.                                                                                                                                                                                               |
| `worker/`       | One Web Worker hosting scanner, generator, signals and outline behind a typed message protocol with progress events.                                                                                                          |
| `render/`       | Camera, chunked tile cache, glyph drawing, fog layer and minimap (Canvas 2D, no image assets).                                                                                                                                |
| `ui/`           | Input and movement, panels, search, fog, share and snapshot export, the accessibility list, help.                                                                                                                             |

**Determinism** is a hard rule, because shareable links depend on it:

- All randomness comes from a seeded PRNG with a derived stream per purpose (`deriveRng(seed, label)`),
  so a change in one subtree does not reshuffle unrelated rooms.
- Paths are always ordered with `comparePaths` (UTF-16 code-unit order), never locale-aware sorting.
- Layout coordinates are integer tile units.
- ESLint bans `Math.random()`, `Date.now()`, `localeCompare` and `Intl.Collator` in the deterministic
  modules (`core`, `scanner/normalize`, `generator`, `signals`, `outline`, `link`).
- Tree walks are iterative, so a repo nested thousands of folders deep cannot overflow the stack.

**Tests:** 589 unit tests in 47 files (Vitest) cover the scanner (against recorded GitHub API
responses and a fixture repo), the generator (same seed gives identical output, every room reachable,
and in every layout: halls never touch a wall or cross, checked on 200 random repos; a 100,000-file
performance test per layout), signals, outline, link and UI logic. 24 Playwright end-to-end tests
drive the real app in Chromium: loading, walking, files, fog, the layout switch, links, error states,
keyboard use, accessibility, and the offline snapshot against the production build. CI runs lint,
typecheck, formatting, unit tests and the build; the GitHub Pages deploy runs only when started by hand.

## Known limitations

- **No git history.** GitHub repos show no age signals. For local folders, "recently modified" and
  "untouched" use file modified time, which is not commit time.
- **Monsters mean "no test by name"**, not failing tests.
- **Outlines are regex-based** and may miss or misread unusual syntax. Eight language families only.
- **GitHub trees over about 100k entries / 7 MB are truncated** by GitHub's API; LCE shows a banner
  saying so.
- **GitHub's unauthenticated limit is 60 API requests per hour per IP.** Loading a repo costs 2 to 3.
  There is no token support; if you hit the limit, drop a local clone instead.
- **GitHub content scanning is bounded.** After the map appears you are offered a scan of up to 300
  files (20 MB at most): text files in outlined languages first, then largest first. Traps outside
  that subset only appear once you open the file. Local folders scan every text file up to 2 MB.
- Only public repositories work (no private repos, no authentication).
- **Folders picked through the fallback differ slightly.** Browsers without the File System Access API
  (Firefox, Safari) use a plain file input, which never reports empty folders. The same folder can
  therefore give a slightly different map there than when dropped, or picked in Chrome/Edge, where
  empty folders still appear as rooms.

## Development

Requires Node 22 or newer (Node 24 recommended).

| Command              | Does                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run dev`        | Start the dev server                                                                                |
| `npm run build`      | Production build into `dist/`                                                                       |
| `npm run preview`    | Serve the production build                                                                          |
| `npm test`           | Run unit tests once (`npm run test:watch` to watch)                                                 |
| `npm run e2e`        | Playwright end-to-end tests (run `npx playwright install chromium` once first)                      |
| `npm run lint`       | ESLint                                                                                              |
| `npm run typecheck`  | TypeScript check (strict)                                                                           |
| `npm run format`     | Prettier                                                                                            |
| `npm run record-gif` | Rebuild, drive the real app with Playwright, and re-record `docs/media/demo.gif` and `overview.png` |

The design is written up in [`docs/spec.md`](docs/spec.md) (layouts: [`docs/spec-layouts.md`](docs/spec-layouts.md); 3D view: [`docs/spec-3d.md`](docs/spec-3d.md)) and the prior-art notes are in
[`docs/research.md`](docs/research.md). The recorder's only extra dev dependencies are
[`gifenc`](https://github.com/mattdesl/gifenc) and [`pngjs`](https://github.com/pngjs/pngjs) (both MIT).

### Deploying

The CI workflow has a `deploy` job that publishes `dist/` to GitHub Pages. It is manual: open the
Actions tab, pick **CI**, and use **Run workflow** on `main`; it deploys once the checks pass.
One-time setup: in the repo, _Settings, Pages, Source: GitHub Actions_ (GitHub Pages needs a public
repo or a paid plan). The build uses a relative base path, so it works under a
`https://<user>.github.io/<repo>/` subpath. Any other static host works too: serve the `dist/` folder.

## Credits

LCE is inspired by earlier tools that map code to space, such as
[Repos & Dungeons](https://github.com/dbl8005/repos-and-dungeons) and the CodeCity line of research
(Wettel and Lanza), and by the roguelike genre. The ideas borrowed (a bounded room count, square-root
room sizing, folding small folders into their parent, determinism) are listed in
[`docs/research.md`](docs/research.md). **No code or assets were copied from any other project**; all
tiles and glyphs are drawn in code.

## License

[MIT](LICENSE) © 2026 Liquador.
