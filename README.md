# Liquador's Code Explorer (LCE)

**See a code repository as a map of its folders.** Every folder is a card on a grid, lines follow
the real folder tree, and each card shows what kinds of files it holds. You can explore it with
mouse, keyboard or touch, or **with your hands through the webcam**. It runs entirely in your
browser: no server, no install, nothing uploaded. Its one runtime library is
[MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe) (Apache-2.0), for hand tracking.

The goal is **orientation**: where things are, how big they are, and what they are made of.

## Try it

- **Hosted:** not published yet. The repo is private, and GitHub Pages needs a public repo or a paid
  plan. When that changes, enable Pages (Source: GitHub Actions) and run the CI workflow by hand from
  the Actions tab.
- **Locally:**

  ```sh
  npm install
  npm run dev
  ```

  then open the address Vite prints. Needs Node 22 or newer.

## How to use it

1. **Open a repository.** Type `owner/repo` (or paste a GitHub URL) for a public GitHub repo, or drop
   a folder onto the page (or press _Choose folder_).
2. **Read the map.** Each card is a folder: its name, its path, how many files it holds (and how many
   are in everything below it), and a bar of its own files by type. Small tags under the bar (`TS 8`,
   `CSS 2`…) name the colours, so colour is never the only cue. A chain of folders with nothing else
   in them (`src/main/java/com/acme`) is shown as one card. Dependency and build folders such as
   `node_modules` are **collapsed**: one card with totals, contents not listed.
3. **Select a folder** (click it, tap it, or use the arrow keys). Its lines to its parent and children
   light up and the details panel opens. Select it again, or press _Show files_, for its files; pick a
   file to see its size, lines, TODO notes, an outline of its functions and classes, and its text.
4. **Filter by type.** _Types_ (or `L`) opens the legend. Each row toggles that file type: folders
   without any of the chosen types fade out, and a row under the top bar says what is shown.
5. **Search.** `/` searches every file and folder. `type:ts` (or `type:css,tests`…) limits the results
   to those types.
6. **Share.** _Share_ copies a link to the same commit and the selected folder. Local folders cannot
   be put in a link; _Export snapshot_ saves one `.html` file that opens anywhere, offline.

### Mouse, keyboard, touch

| Action                    | Mouse          | Keyboard             | Touch            |
| ------------------------- | -------------- | -------------------- | ---------------- |
| Select a folder           | click          | arrow keys           | tap              |
| Show its files            | click it again | `Enter`              | tap it again     |
| Zoom to a folder          | double-click   | `F`                  | double-tap       |
| Move the view             | drag           | `Shift` + arrow keys | drag             |
| Zoom                      | wheel          | `+` / `-`            | two-finger pinch |
| Show the whole repository | _Show all_     | `0`                  | _Show all_       |
| Back (file, list, folder) | `Esc`          | `Esc` / `Backspace`  | back button      |
| Search / legend / help    | buttons        | `/` / `L` / `?`      | buttons          |

### With your hands

Press **Turn on camera**. A red **Camera on** pill and a **Turn off** button stay in the top bar for
as long as the camera is on, and a small mirrored preview shows what the camera sees.

| Gesture                                   | Does                                                         |
| ----------------------------------------- | ------------------------------------------------------------ |
| Point with your index finger              | Move the cursor                                              |
| Pinch (thumb and index finger) and let go | Select; pinch again to show the files. On a button, press it |
| Pinch and move                            | Move the view                                                |
| Pinch with both hands, spread or close    | Zoom                                                         |
| Hold an open palm (about half a second)   | Back                                                         |
| Make a fist                               | Freeze the cursor while you move your hand                   |

A hint at the bottom of the screen says what the next gesture does. Cards too small to aim at are
zoomed to first. _Right hand leads_ switches which hand moves the cursor when both are visible.

## Privacy

- A **local folder is never uploaded.** It is read with browser APIs and stays on your machine.
- **The camera is off until you press _Turn on camera_**, and that choice is never remembered: every
  visit starts with it off. It turns off when you press _Turn off_, when the page is hidden, and when
  you open another repository.
- **Camera frames never leave the browser.** They go to a hand tracker running in a Web Worker on your
  own machine, are discarded straight after, and are never stored or sent anywhere. Only 21 landmark
  points per hand come back, and those are not stored either. The tracking model and runtime are served
  from LCE itself, not from a CDN, and nothing is downloaded for them until you turn the camera on.
- LCE contacts only two other hosts, **`api.github.com`** and **`raw.githubusercontent.com`**, and only
  when you load a GitHub source. The production build's Content-Security-Policy enforces that list,
  for the hand tracker too: it allows scripts and WebAssembly from LCE's own origin only, and no web
  fonts at all.
- No analytics, no tracking, no cookies, no tokens or accounts.
- **Snapshots are offline.** An exported `.html` file holds the viewer and the file tree, and its own
  policy blocks all network access. File contents are left out unless you tick the box. Snapshots
  never offer the camera.
- The high-contrast setting and which hand leads are kept in your browser's `localStorage`; the app
  works without it.

## Shareable links

```
#src=gh:owner/repo@<40-character commit sha>&lv=1&focus=src/app
```

`lv` is the layout version (the same tree always gives the same picture within a version), `focus`
the selected folder, and an optional `collapsed=a,b` changes the list of collapsed folders. Links
from older versions of LCE still open the right repository.

## Architecture

```
home.ts ─► main.ts ─► worker (inline): GitHub / local scanner ─► normalize ─► FileTree
                                       folder tree ─► chain compaction ─► grid layout ─► edges
           explorerApp.ts ◄── GridLayout
             CardRenderer (Canvas 2D) · panels (DOM) · search · help
             input: pointer, keyboard, touch ─┐
             hands: camera ─► tracker worker ─► gestures ─┴─► Commands ─► view/state.ts reduce()
```

- **Layout** (`src/layout/`): a shelf-packed tidy tree on a regular grid. Each folder's subtree takes a
  block of cells; children wrap onto shelves so wide folders stay compact; one empty column under each
  card carries its lines, so lines never cross a card or each other. Deterministic and iterative;
  5,000 files lay out in about 10 ms, 100,000 in about 0.3 s.
- **File types** (`src/model/fileType.ts`): 11 categories, each with a colour that passes contrast
  checks in both themes and a text tag.
- **Hands** (`src/hands/`): MediaPipe HandLandmarker in a worker (one frame in flight, newer frames
  dropped), a One Euro filter, pose classification relative to hand size, and a pure gesture state
  machine tested with synthetic landmark recordings.
- **Commands** (`src/input/commands.ts`, `src/view/state.ts`): every input source produces the same
  commands, so anything a hand can do, a mouse, keyboard or finger can too.

The design is in [`docs/spec-explorer.md`](docs/spec-explorer.md) and the build-up in
[`docs/plan-explorer.md`](docs/plan-explorer.md).

### The hand pack and the build

The app shell is one JavaScript file and one stylesheet (the snapshot export inlines exactly those).
Hand tracking is a separate pack in `dist/hands/`: the tracker worker, MediaPipe's WebAssembly runtime
(copied from `node_modules` by `npm run hands:pack`, which `dev` and `build` run first) and the model
`public/hands/hand_landmarker.task` (committed; its source, license and SHA-256 are in
[`public/hands/MODEL.md`](public/hands/MODEL.md)). `npm run check:dist` verifies all of this after a build.

## Known limitations

- **Hand tracking needs a webcam, good light and a secure page** (https or localhost). It is not
  available in snapshot files.
- **GitHub trees over about 100k entries / 7 MB are truncated** by GitHub's API; LCE shows a banner.
- **GitHub's unauthenticated limit is 60 API requests per hour per IP.** Loading a repo costs 2 to 3,
  and each opened file one more. There is no token support; drop a local clone instead.
- Only public GitHub repositories work (no authentication).
- **Outlines are regex-based** and may miss unusual syntax.
- **Folders picked through the fallback** (Firefox, Safari) never report empty folders, so the same
  folder can show one card fewer there than when dropped in Chrome or Edge.

## Development

Requires Node 22 or newer (Node 24 recommended).

| Command              | Does                                                                           |
| -------------------- | ------------------------------------------------------------------------------ |
| `npm run dev`        | Start the dev server                                                           |
| `npm run build`      | Production build into `dist/`                                                  |
| `npm run check:dist` | Check the build: one script and one stylesheet, and a complete hand pack       |
| `npm run preview`    | Serve the production build                                                     |
| `npm test`           | Unit tests (`npm run test:perf` runs the layout timing targets on their own)   |
| `npm run e2e`        | Playwright end-to-end tests (run `npx playwright install chromium` once first) |
| `npm run lint`       | ESLint                                                                         |
| `npm run typecheck`  | TypeScript check (strict)                                                      |
| `npm run format`     | Prettier                                                                       |

End-to-end tests never use a real camera: hand gestures are synthetic landmark frames fed through a
dev-only hook, and the camera tests use Chromium's fake camera against the production build. In the
dev build, _Record 5 s_ saves landmark numbers (never images) as a test fixture for
`tests/fixtures/hands/`.

### Deploying

The CI workflow has a manual `deploy` job that publishes `dist/` to GitHub Pages (Actions tab, **CI**,
**Run workflow** on `main`). Any other static host works too: serve `dist/`. The build uses a relative
base path, so it works under a subpath.

## Credits

Hand tracking uses Google's MediaPipe Hand Landmarker model and runtime (Apache-2.0). The One Euro
filter follows the published description by Casiez, Roussel and Vogel (CHI 2012). **No code or assets
were copied from any other project**; everything on screen is drawn in code.

## License

[MIT](LICENSE) © 2026 Liquador.
