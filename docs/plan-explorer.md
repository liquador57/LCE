# Plan: the hand-driven code explorer

Implements [spec-explorer.md](spec-explorer.md). Read the spec first; section numbers below
(§) point into it.

## How to use this plan

- **Branch:** `build/explorer`, cut from `main` (§3). Nothing in this plan merges, pushes or
  rewrites `main`.
- **Every task is test-first:** write the named failing test, run it and see it fail for the right
  reason, write the smallest code that passes, run the task's verify commands, commit.
- **Verify commands** (named per task):
  - `L` = `npm run lint`
  - `T` = `npm run typecheck`
  - `U` = `npm test`
  - `E` = `npx playwright test` (or the named spec file: `npx playwright test e2e/<file>`)
  - `P` = `npx prettier --check src tests e2e scripts` (CI runs it, `.github/workflows/ci.yml`)
- Each task ends green on `L T U P`; tasks that touch the browser also run `E` for their spec files.
- The app keeps working after every task. The old dungeon UI stays in place until task 27 switches
  `main.ts` to the new explorer, and is deleted in task 33.
- **Gates** (marked ⛔) need the owner: a decision, a file only the owner can provide, or a manual
  check with a real webcam. Stop there and ask.

## Phases

| Phase                      | Tasks | Outcome                                                                         |
| -------------------------- | ----- | ------------------------------------------------------------------------------- |
| 0. Setup                   | 1     | branch, green baseline                                                          |
| 1. Hand-tracking spike     | 2–7   | webcam → cursor in the real app; measured fps; CSP and build questions answered |
| 2. Gesture logic (pure)    | 8–15  | gestures recognized from landmark fixtures                                      |
| 3. Model and layout (pure) | 16–22 | grid layout, edges, palette, stats                                              |
| 4. Worker and view logic   | 23–25 | worker serves layouts; command reducer                                          |
| 5. Explorer UI             | 26–31 | the new explorer replaces the dungeon, mouse/keyboard/touch complete            |
| 6. Hands in the explorer   | 32    | gestures drive the explorer                                                     |
| 7. Removal and hardening   | 33–38 | dungeon and 3D deleted, wording, privacy, build checks, docs                    |

38 tasks.

---

## Phase 0: setup

### Task 1. Branch and baseline ⛔

- **Gate:** owner confirms open question 5 (`main` already contains `build/3d`; §2.1) and approves
  creating `build/explorer` from `main`.
- **Do:** `git switch -c build/explorer main`. No code changes.
- **Failing test first:** none (baseline). Record the current timings printed by
  `tests/generator/perf.test.ts` for later comparison.
- **Verify:** `L T U P E` all green on the new branch before any change.

---

## Phase 1: hand-tracking spike

Goal: a real webcam moving a dot on the existing app, inference in a worker, assets from our own
origin under the production CSP. The spike code is kept (it becomes the tracker), but its cursor
overlay is replaced in task 32.

### Task 2. Add the MediaPipe dependency and the hand-pack script ⛔

- **Gate:** owner answers open questions 1 and 3 (model license, rule change) and places
  `public/hands/hand_landmarker.task` (downloaded by the owner from Google's official source).
  This plan does not download it.
- **Files:** `package.json` (add `@mediapipe/tasks-vision`, exact version), `scripts/hands-pack.mjs`,
  `scripts/handsPackManifest.mjs` (pure), `public/hands/MODEL.md` (source URL, version, license,
  SHA-256), `.gitignore` (ignore `public/hands/wasm/`, which is generated).
- **Interfaces:**
  ```js
  // scripts/handsPackManifest.mjs
  export const MODEL_SHA256 = "<pinned by owner>";
  /** Files the pack must contain, relative to public/hands/. */
  export function packFiles(wasmDirListing /* string[] */) /* -> { copy: string[], model: string } */;
  export function checkModel(bytes /* Uint8Array */) /* -> { ok: boolean, sha256: string } */;
  ```
  `npm run hands:pack` copies `node_modules/@mediapipe/tasks-vision/wasm/*` to `public/hands/wasm/`
  and checks the model hash; `predev` and `prebuild` run it.
- **Failing test first:** `tests/build/handsPack.test.ts`: `packFiles` keeps the loader `.js` and
  `.wasm` files and rejects anything else; `checkModel` fails on wrong bytes and passes on a fixture
  whose hash is computed in the test.
- **Verify:** `npm run hands:pack`, then `L T U P`. Record the real file names and sizes in
  `public/hands/MODEL.md` (this resolves the [unverified] sizes and path in §6.1–6.2).

### Task 3. CSP as a tested constant

- **Files:** `src/csp.ts` (new), `vite.config.ts` (imports it), `tests/csp.test.ts`.
- **Interfaces:**
  ```ts
  export const APP_CSP: string; // §6.3 "New"
  export function cspDirectives(csp: string): Map<string, string[]>;
  ```
- **Failing test first:** `tests/csp.test.ts`: `script-src` is exactly `'self' 'wasm-unsafe-eval'`;
  `font-src` is `'none'`; `connect-src` is exactly `'self'` plus the two GitHub hosts (same as
  `vite.config.ts:3-4` today); no directive contains `*`, `http:` or a CDN host.
- **Verify:** `L T U P`, `npm run build`, then `npx playwright test e2e/snapshot.spec.ts` (runs on
  the production preview, so it proves the new CSP does not break the built app).

### Task 4. Tracker protocol and client with backpressure

- **Files:** `src/hands/protocol.ts`, `src/hands/trackerClient.ts`,
  `tests/hands/trackerClient.test.ts`.
- **Interfaces:**
  ```ts
  // protocol.ts
  export type TrackerReq =
    | { type: "init"; baseUrl: string; delegate: "GPU" | "CPU" }
    | { type: "frame"; t: number; bitmap: ImageBitmap }
    | { type: "close" };
  export type TrackerRes =
    | { type: "ready"; delegate: "GPU" | "CPU" }
    | { type: "result"; frame: HandFrame; inferMs: number }
    | { type: "error"; message: string };
  // trackerClient.ts
  export interface TrackerWorkerLike {
    postMessage(m: unknown, transfer?: Transferable[]): void;
    onmessage: ((e: MessageEvent) => void) | null;
    onerror: ((e: ErrorEvent) => void) | null;
    terminate(): void;
  }
  export class TrackerClient {
    constructor(worker: TrackerWorkerLike);
    init(baseUrl: string): Promise<"GPU" | "CPU">; // tries GPU, falls back to CPU
    /** Sends the frame unless one is in flight; returns false (and closes the bitmap) when dropped. */
    offer(t: number, bitmap: { close(): void }): boolean;
    onResult(cb: (f: HandFrame, inferMs: number) => void): void;
    close(): void;
  }
  ```
  `HandFrame` types go in `src/hands/landmarks.ts` (§4.3).
- **Failing test first:** with a fake worker: a second `offer` while one is in flight returns `false`
  and closes the dropped bitmap; after a `result` the next `offer` is sent; the bitmap is in the
  transfer list; an `error` during `init` with GPU retries once with CPU; `close` terminates.
- **Verify:** `L T U P`.

### Task 5. Tracker worker

- **Files:** `src/hands/tracker.worker.ts`, `src/hands/toHandFrame.ts` (pure),
  `tests/hands/toHandFrame.test.ts`.
- **Interfaces:**
  ```ts
  /** Converts a HandLandmarkerResult-shaped object to our HandFrame; drops hands without 21 points. */
  export function toHandFrame(
    t: number,
    r: {
      landmarks: { x: number; y: number; z: number }[][];
      handedness: { categoryName: string; score: number }[][];
    },
  ): HandFrame;
  ```
  The worker: on `init`, `FilesetResolver.forVisionTasks(baseUrl + "hands/wasm")` and
  `HandLandmarker.createFromOptions(..., { baseOptions: { modelAssetPath: baseUrl +
"hands/hand_landmarker.task", delegate }, runningMode: "VIDEO", numHands: 2 })`; on `frame`,
  `detectForVideo(bitmap, t)`, `bitmap.close()`, post `result` with `inferMs`.
  Created from main with `new Worker(new URL("./hands/tracker.worker.ts", import.meta.url))`
  (classic). Record in the task notes which file Vite emits for it and that `index.html` still links
  one script and one stylesheet.
- **Failing test first:** `toHandFrame` maps handedness names, keeps order, drops a hand with 20
  points, rejects unknown handedness labels.
- **Verify:** `L T U P`, `npm run build`, inspect `dist/` (one JS + one CSS linked from
  `index.html`, tracker file and `hands/` present).

### Task 6. Camera control and the spike cursor in the current app

- **Files:** `src/hands/camera.ts`, `src/hands/cameraErrors.ts` (pure), `src/hands/spike.ts`
  (temporary overlay: one dot at the mirrored index tip), `src/ui/app.ts` (a "Turn on camera" button
  in the toolbar, dev and prod, plus the "Camera on" pill with "Turn off"), `src/main.ts`
  (`window.__lceHandsStatus` dev hook exposing `"off" | "starting" | "tracking" | "error"`),
  `tests/hands/cameraErrors.test.ts`, `e2e/camera.spec.ts`, `playwright.config.ts` (a `camera`
  project on the preview server with
  `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` and the `camera` permission).
- **Interfaces:**
  ```ts
  export type CameraSession = { video: HTMLVideoElement; stop(): void };
  export function startCamera(
    onFrame: (t: number, bitmap: ImageBitmap) => void,
  ): Promise<CameraSession>;
  /** Plain-language message for a getUserMedia failure (§5). */
  export function cameraErrorMessage(e: unknown): string;
  ```
  `startCamera` uses `requestVideoFrameCallback` and `createImageBitmap`; it stops all tracks on
  `stop()`, on `visibilitychange` to hidden, and on `pagehide`.
- **Failing tests first:**
  - unit: `cameraErrorMessage` for `NotAllowedError`, `NotFoundError`, `NotReadableError`, an
    unknown error, and a non-error value.
  - e2e `camera.spec.ts` (preview build, fake camera): the camera is off on load and no `/hands/`
    request has been made; clicking "Turn on camera" shows "Camera on"; status reaches `tracking`;
    the console has no CSP violation; "Turn off" removes the pill and stops the track
    (`video.srcObject` tracks all `ended`); hiding the page (`page.evaluate` dispatching
    `visibilitychange` with `document.hidden` stubbed, or opening and focusing a second page) turns it
    off.
- **Verify:** `L T U P`, `npx playwright test e2e/camera.spec.ts`.

### Task 7. Spike check with a real webcam ⛔

- **Gate:** the owner runs `npm run build && npm run preview`, turns on the camera, and reports.
  Claude does not open the camera.
- **Checklist** (results go into `docs/spec-explorer.md` §4 and §6, replacing [unverified] marks):
  1. The dot follows the index fingertip, mirrored correctly.
  2. Delegate used (GPU or CPU) and median `inferMs` / fps from the dev overlay
     (`localStorage["lce.handsDebug"] = "1"`).
  3. Which hand MediaPipe calls "Left" when the owner raises the right hand (§4.6).
  4. Landmark numbering: tip indices 4 and 8 are thumb and index (§4.3).
  5. In the preview build: tracking works with the §6.3 CSP; it fails if `'wasm-unsafe-eval'` is
     removed (try once, then restore); any extra directive the console asks for (`blob:` in
     `script-src`, `media-src`).
  6. Real pack sizes and memory use (Task Manager / `performance.memory`).
- **Decision:** if the worker route fails or fps < 30 with both delegates, switch to the main-thread
  fallback in §4.2 and lower the fps target; record the decision in the spec before Phase 2.
- **Optional:** the owner records 5 s of landmarks per gesture with the dev recorder (added in task 15) for `tests/fixtures/hands/`.

---

## Phase 2: gesture logic (pure)

All of phase 2 is pure TypeScript under `src/hands/`, tested in Node with synthetic fixtures. No DOM.

### Task 8. Synthetic hand poses for tests

- **Files:** `tests/helpers/handPose.ts`, `tests/helpers/handPose.test.ts`.
- **Interfaces:**
  ```ts
  export type PoseName = "point" | "pinch" | "openPalm" | "fist" | "relaxed";
  /** A 21-point hand at (cx, cy) in image coords, `size` = wrist→middle-MCP distance. */
  export function makeHand(
    pose: PoseName,
    o: {
      cx: number;
      cy: number;
      size: number;
      handedness?: "Left" | "Right";
      noise?: number;
      seed?: string;
    },
  ): HandSample;
  /** Timed frames at `fps`, interpolating position between keyframes and switching poses at given times. */
  export function sequence(fps: number, keys: { t: number; hands: HandSample[] }[]): HandFrame[];
  ```
- **Failing test first:** a "pinch" hand has `dist(4,8) / size < 0.2`; an "openPalm" has all tips
  farther from the wrist than their PIP joints; the same seed gives identical output; `sequence`
  timestamps are strictly increasing.
- **Verify:** `L T U P`.

### Task 9. One Euro filter

- **Files:** `src/hands/oneEuro.ts`, `tests/hands/oneEuro.test.ts`.
- **Interfaces:**
  ```ts
  export type OneEuroParams = { minCutoff: number; beta: number; dCutoff: number };
  export type OneEuroState = { x: number; dx: number; t: number } | null;
  export function oneEuro(
    s: OneEuroState,
    x: number,
    tMs: number,
    p: OneEuroParams,
  ): { s: OneEuroState; y: number };
  export const CURSOR_FILTER: OneEuroParams; // §4.5 starting values
  ```
- **Failing test first:** first sample passes through; a constant signal stays constant; seeded
  ±3 px noise on a still point is reduced to < 2 px peak-to-peak after 10 frames; a 1,000 px/s ramp
  lags by less than one frame's motion after 10 frames; a repeated or earlier timestamp does not
  produce NaN.
- **Verify:** `L T U P`.

### Task 10. Pose features and classification

- **Files:** `src/hands/pose.ts`, `tests/hands/pose.test.ts`.
- **Interfaces:**
  ```ts
  export const LM: {
    WRIST: 0;
    THUMB_TIP: 4;
    INDEX_PIP: 6;
    INDEX_TIP: 8;
    MIDDLE_MCP: 9;
    PINKY_MCP: 17;
    PINKY_TIP: 20; /* … */
  };
  export function handSize(h: HandSample): number;
  export function extendedFingers(h: HandSample): {
    thumb: boolean;
    index: boolean;
    middle: boolean;
    ring: boolean;
    pinky: boolean;
  };
  export function pinchRatio(h: HandSample): number;
  export type Pose = "point" | "pinch" | "openPalm" | "other";
  /** `wasPinching` gives the hysteresis of §4.4 (enter < 0.25, leave > 0.40). */
  export function classifyPose(h: HandSample, wasPinching: boolean): Pose;
  ```
- **Failing test first:** each synthetic pose at three sizes (near, middle, far) and both
  handednesses classifies correctly; a ratio of 0.32 stays "pinch" if `wasPinching` and is not
  "pinch" otherwise; a fist is "other".
- **Verify:** `L T U P`.

### Task 11. Gesture state machine: cursor, freeze, hand lost

- **Files:** `src/hands/gestures.ts`, `tests/hands/gestures.cursor.test.ts`.
- **Interfaces:**
  ```ts
  export type GestureConfig = { /* thresholds and times from §4.4–4.7 */ };
  export const DEFAULT_GESTURES: GestureConfig;
  export type GestureEvent =
    | { type: "cursor"; x: number; y: number; mode: "point" | "pinch" | "frozen" | "palmHold"; progress?: number }
    | { type: "cursorHidden" }
    | { type: "tap"; x: number; y: number }
    | { type: "dragStart"; x: number; y: number } | { type: "dragMove"; dx: number; dy: number } | { type: "dragEnd" }
    | { type: "zoom"; cx: number; cy: number; factor: number }
    | { type: "back" };
  export type GestureState;   // opaque
  export function initialGestures(): GestureState;
  /** Positions in this layer are normalized camera coords already mirrored; mapping to px is task 14. */
  export function stepGestures(s: GestureState, f: HandFrame, cfg: GestureConfig): { s: GestureState; events: GestureEvent[] };
  ```
- **Failing test first:** a point sequence emits `cursor` events following the index tip; the cursor
  appears only after 2 frames with a hand; a fist emits `mode: "frozen"` with the last position; a
  250 ms gap keeps the cursor, a 350 ms gap emits `cursorHidden`; on return the first `cursor` is at
  the new position.
- **Verify:** `L T U P`.

### Task 12. Pinch tap and pinch drag

- **Files:** `src/hands/gestures.ts`, `tests/hands/gestures.pinch.test.ts`.
- **Failing test first:**
  - pinch held 120 ms then released, still: exactly one `tap`, at the position from 80 ms before the
    pinch began (not where the index tip dipped to);
  - a one-frame pinch (noise): no `tap`;
  - pinch held 600 ms without moving: `dragStart` then `dragEnd`, no `tap`;
  - pinch moved 40 px over 200 ms: `dragStart`, `dragMove` deltas summing to the movement, `dragEnd`
    on release, no `tap`;
  - hand lost during a drag for > 300 ms: `dragEnd`, no `tap`.
- **Verify:** `L T U P`.

### Task 13. Two-hand pinch zoom (shared with touch)

- **Files:** `src/input/twoPointZoom.ts`, `src/hands/gestures.ts`,
  `tests/input/twoPointZoom.test.ts`, `tests/hands/gestures.zoom.test.ts`.
- **Interfaces:**
  ```ts
  /** Zoom factor and centre from two points moving from (a0, b0) to (a1, b1); also the pan of the midpoint. */
  export function twoPointZoom(
    a0: Pt,
    b0: Pt,
    a1: Pt,
    b1: Pt,
  ): { factor: number; cx: number; cy: number; dx: number; dy: number };
  ```
- **Failing test first:** `twoPointZoom`: points moving apart to twice the distance give factor 2
  around the midpoint; equal points do not divide by zero. Gestures: two pinching hands moving apart
  emit `zoom` events whose factors multiply to the distance ratio; a second pinch starting 400 ms
  after the first, while the first is no longer held, does not zoom; changes under 2% emit nothing;
  during a zoom, no `tap` or `drag*` events.
- **Verify:** `L T U P`.

### Task 14. Open palm back, and mapping to the screen

- **Files:** `src/hands/gestures.ts`, `src/hands/mapping.ts`, `tests/hands/gestures.palm.test.ts`,
  `tests/hands/mapping.test.ts`.
- **Interfaces:**
  ```ts
  export type ActiveBox = { x0: number; y0: number; x1: number; y1: number }; // §4.5 default
  export function toScreen(
    p: { x: number; y: number },
    box: ActiveBox,
    view: { w: number; h: number },
  ): { x: number; y: number }; // mirrors x, clamps
  export function pickHands(
    f: HandFrame,
    dominant: "Left" | "Right",
  ): { primary: HandSample | null; secondary: HandSample | null };
  ```
- **Failing test first:** palm held 400 ms emits one `back`; `cursor.progress` rises from 0 to 1 over
  the hold; holding longer does not emit a second `back`; dropping the palm 300 ms re-arms it.
  `toScreen`: box corners map to viewport corners, x is mirrored, points outside clamp. `pickHands`:
  one hand is primary whatever its handedness; with two, the dominant one is primary.
- **Verify:** `L T U P`.

### Task 15. Landmark recorder and recorded fixtures (dev only)

- **Files:** `src/hands/recorder.ts` (pure buffer + serializer), dev-only button wiring in
  `src/hands/spike.ts`, `tests/hands/recorder.test.ts`, `tests/hands/recorded.test.ts`.
- **Interfaces:** `export function serializeFrames(frames: HandFrame[]): string` (rounds to 4
  decimals, no image data, a `{ format: "lce-hands", version: 1, frames }` envelope) and
  `parseFrames(json: string): HandFrame[] | { error: string }`.
- **Failing test first:** round trip is lossless at 4 decimals; a file with extra keys or an image
  field is rejected; `recorded.test.ts` runs every `tests/fixtures/hands/*.json` through
  `stepGestures` and checks the expected events stored next to it (`*.expected.json`). With no
  recorded files yet it runs on one synthetic file generated by `handPose.ts` and checked in.
- **Verify:** `L T U P`. Check that `import.meta.env.DEV` removes the recorder from `dist/` (search
  the built JS for `lce-hands`).

---

## Phase 3: model and layout (pure)

### Task 16. File categories

- **Files:** `src/model/fileType.ts`, `tests/model/fileType.test.ts`; `isTestFile` moves here from
  `src/signals/signals.ts:63` (signals re-exports it until task 33).
- **Interfaces:**
  ```ts
  export type FileCategory =
    | "ts"
    | "js"
    | "style"
    | "markup"
    | "data"
    | "docs"
    | "media"
    | "config"
    | "test"
    | "code"
    | "other";
  export const CATEGORY_ORDER: readonly FileCategory[];
  export const CATEGORY_LABEL: Record<FileCategory, string>;
  export function categorize(path: string, ext: string): FileCategory; // §9.1, first match wins
  export function extTag(path: string, ext: string): string; // "TS", "TSX", "FILE", max 5 chars + "…"
  export function isTestFile(path: string): boolean;
  ```
- **Failing test first:** a table of about 40 paths (`src/a.ts`→ts, `src/a.test.ts`→test,
  `tests/x.json`→test, `package.json`→config, `vite.config.ts`→config, `.gitignore`→config,
  `README.md`→docs, `logo.png`→media, `main.go`→code, `LICENSE`→other …); `extTag` upper-cases and
  truncates; the moved `isTestFile` cases from `tests/signals/signals.test.ts` pass here.
- **Verify:** `L T U P`.

### Task 17. Neutral theme and file-type palette with contrast tests

- **Files:** `src/render/palette.ts`, `src/styles.css` (`:root` defaults), `tests/render/palette.test.ts`.
- **Interfaces:**
  ```ts
  export type CardTheme = {
    page: string;
    card: string;
    cardBorder: string;
    edge: string;
    text: string;
    muted: string;
    accent: string;
    ink: string;
    categories: Record<FileCategory, string>;
  };
  export const CARD_THEMES: { default: CardTheme; highContrast: CardTheme }; // §9.2 values
  ```
  `UI_COLORS` (`palette.ts:94`) gets the neutral values; its CSS defaults stay in sync as today.
- **Failing test first:** every category ≥ 3:1 on `card`; `ink` ≥ 4.5:1 on every category; `text`
  and `muted` ≥ 4.5:1 on `card` and `page`; `cardBorder` ≥ 3:1 on `page`; `edge` ≥ 3:1 on `page`;
  all 11 categories have distinct colours in each theme; the existing `UI_COLORS` checks keep passing.
- **Verify:** `L T U P`.

### Task 18. Folder model, collapsed folders and card stats

- **Files:** `src/model/folders.ts` (moved from `src/generator/folders.ts`, `labyrinth` →
  `collapsed`), `src/core/collapsed.ts` (from `core/labyrinths.ts`, `DEFAULT_COLLAPSED`,
  `isInCollapsed`), `src/model/folderStats.ts`, `tests/model/folders.test.ts` (moved from
  `tests/generator/folders.test.ts`), `tests/model/folderStats.test.ts`. Old names stay as
  re-exports until task 33 so the dungeon keeps compiling.
- **Interfaces:** `export function cardStats(f: FolderNode, mergedFiles: readonly FileNode[], childCount: number): CardStats;` (§10.1)
- **Failing test first:** on the sample fixture repo (`tests/helpers/fixture.ts`): `src/app/ui` has
  2 direct TS files; root `totalFiles` equals the tree's file count; `byCategory` is sorted largest
  first with ties in `CATEGORY_ORDER`; a collapsed `node_modules` has `directFiles` 0 and the
  recursive total.
- **Verify:** `L T U P`.

### Task 19. Chain compaction

- **Files:** `src/layout/compact.ts`, `tests/layout/compact.test.ts`.
- **Interfaces:**
  ```ts
  export type CompactNode = {
    id: string;
    label: string;
    folders: string[];
    node: FolderNode;
    children: CompactNode[];
  };
  export function compactChains(root: FolderNode): CompactNode; // iterative
  ```
- **Failing test first:** `a/b/c/x.ts` gives one card labelled `a/b/c` with id `a/b/c`; a folder with
  a file is not merged into its child; a folder with two subfolders is not merged; the root is never
  merged; a collapsed folder ends a chain; a 10,000-level chain does not overflow the stack.
- **Verify:** `L T U P`.

### Task 20. Grid layout

- **Files:** `src/layout/grid.ts`, `src/core/types.ts` (add `Card`, `GridLayout`; old types stay until
  task 33), `tests/layout/grid.test.ts`, `tests/layout/invariants.ts`,
  `tests/layout/golden/sample-repo.json`.
- **Interfaces:**
  ```ts
  export const LAYOUT_VERSION = 1;
  export const CELL = { cardW: 240, cardH: 136, gapX: 48, gapY: 40 } as const;
  export function layoutGrid(
    root: CompactNode,
    stats: (n: CompactNode) => CardStats,
  ): Omit<GridLayout, "edges">;
  export function shelfWidth(blocks: readonly { w: number; h: number }[]): number; // §7.2
  ```
- **Failing test first:**
  - `shelfWidth` for 300 leaves is 22; for one child it is that child's width;
  - invariants (§7.2) on the fixture repo and on `makeSyntheticTree(5_000)` and `(20_000)`: unique
    cells, children inside the parent's block and below-right of the parent, sibling blocks disjoint,
    trunk lane empty;
  - determinism: two runs give identical `JSON.stringify`; reordering `tree.nodes` input (then
    normalizing) gives the same layout; changing a file size moves nothing;
  - golden: the fixture repo layout equals `golden/sample-repo.json` (written once, reviewed by eye
    in the PR).
- **Verify:** `L T U P`.

### Task 21. Edge routing

- **Files:** `src/layout/edges.ts`, `tests/layout/edges.test.ts`.
- **Interfaces:** `export function routeEdges(cards: readonly Card[]): Edge[];` (§8; world units, uses `CELL`)
- **Failing test first:** on the fixture and synthetic trees: every segment axis-aligned; no segment
  enters any card rectangle (strict interior); segments of different parents neither overlap nor
  cross; each non-root card has exactly one edge ending at its top centre; golden for the fixture.
- **Verify:** `L T U P`.

### Task 22. Hit testing and spatial navigation

- **Files:** `src/layout/hit.ts`, `tests/layout/hit.test.ts`.
- **Interfaces:**
  ```ts
  export type CardIndex;   // grid cell → card, built once per layout
  export function indexCards(cards: readonly Card[]): CardIndex;
  /** Card under world point (wx, wy), or the nearest within `slopWorld` (target assistance, §4.5). */
  export function cardAt(ix: CardIndex, wx: number, wy: number, slopWorld: number): Card | null;
  export function visibleCards(ix: CardIndex, rect: { x: number; y: number; w: number; h: number }): Card[];
  export function neighbour(ix: CardIndex, from: Card, dir: "up" | "down" | "left" | "right"): Card | null;
  ```
- **Failing test first:** a point inside a card hits it; a point in a gutter 10 units from a card hits
  it with slop 24 and not with slop 0; `visibleCards` for a viewport returns exactly the cards
  intersecting it (checked against a brute-force filter on 5,000 files) and does not scan all cards
  (counts visited cells); `neighbour` right from a card returns the nearest card to its right in the
  same row band, and null at the edge.
- **Verify:** `L T U P`.

---

## Phase 4: worker and view logic

### Task 23. Worker serves layouts, folder files and file details

- **Files:** `src/worker/protocol.ts`, `src/worker/handler.ts`, `src/worker/client.ts`,
  `tests/worker/protocol.test.ts`, `tests/worker/layout.test.ts`.
- **Interfaces:** new requests next to the old ones (removed in task 33):
  ```ts
  | { type: "layout"; collapsedNames?: readonly string[] }        // → GridLayout
  | { type: "folderFiles"; cardId: string }                       // → { files: (FileNode & { category: FileCategory; tag: string })[] }
  | { type: "fileDetails"; path: string }                         // → { text; scan; symbols; binary?; unavailable? }
  ```
  `fileDetails` keeps the sealing rule (`handler.ts:442-444`) and the snapshot rules
  (`handler.ts:448-458`).
- **Failing test first:** through `handle()` with the fixture: `layout` returns a layout whose card
  ids equal the compacted folder paths; `folderFiles` for a compacted card lists files from every
  merged folder; `fileDetails` inside `node_modules` errors with `not_found`; a 5,000-file layout's
  structured-clone size (`JSON.stringify` length as a proxy) is ≤ 200 KB; layout for 5,000 files
  ≤ 50 ms in the handler (logged, generous bound).
- **Verify:** `L T U P`.

### Task 24. Layout performance tests

- **Files:** `tests/layout/perf.test.ts`.
- **Failing test first:** `compactChains + layoutGrid + routeEdges + stats` for
  `makeSyntheticTree(5_000)` ≤ 20 ms (median of 5 runs, after one warm-up) and for `100_000` ≤ 1.5 s,
  mirroring `tests/generator/perf.test.ts:5-16`. It fails first only if the code is too slow; if it
  passes immediately, keep it as the regression guard.
- **Verify:** `L T U P`.

### Task 25. View state and the command reducer

- **Files:** `src/view/state.ts`, `src/input/commands.ts`, `tests/view/state.test.ts`.
- **Interfaces:** `Command` from §11, plus
  ```ts
  export type ViewState = {
    selected: string | null;
    focused: string | null;
    sheet: string | null;
    file: string | null;
    filter: ReadonlySet<FileCategory>;
    camera: { x: number; y: number; zoom: number };
  };
  export type Effect =
    | { type: "loadFolderFiles"; cardId: string }
    | { type: "loadFile"; path: string }
    | { type: "animateCamera"; to: { x: number; y: number; zoom: number } }
    | { type: "announce"; text: string }
    | { type: "openSearch" }
    | { type: "openHelp" };
  export function reduce(
    s: ViewState,
    c: Command,
    ctx: { index: CardIndex; view: { w: number; h: number } },
  ): { state: ViewState; effects: Effect[] };
  ```
- **Failing test first:** `activate` on a card selects it; on the selected card opens the sheet
  (`loadFolderFiles`); on a card under 48 px tall on screen focuses instead (§4.5); `back` unwinds
  file → sheet → focus → selection → no-op; `zoomAt` keeps the world point under (x, y) (same math as
  `Camera.zoomAt`, `camera.ts:39-46`) and clamps; `moveSelection` uses `neighbour`; `toggleType`
  adds and removes a category; every change of selection emits one `announce`.
- **Verify:** `L T U P`.

---

## Phase 5: explorer UI

### Task 26. Card renderer

- **Files:** `src/render/cardRenderer.ts`, `src/render/cardDraw.ts` (pure draw-list builder),
  `src/render/camera.ts` (add `fitRect`), `tests/render/cardDraw.test.ts`,
  `tests/render/camera.test.ts`.
- **Interfaces:**
  ```ts
  export type DrawItem =
    | { kind: "edge"; points: [number, number][]; accent: boolean }
    | { kind: "card"; card: Card; lod: 0 | 1 | 2 | 3; dim: boolean; selected: boolean; hovered: boolean };
  export function lodFor(cardScreenH: number): 0 | 1 | 2 | 3;               // §10.1 table
  export function drawList(layout: GridLayout, ix: CardIndex, cam: Camera, view: ViewState, hovered: string | null): DrawItem[];
  export class CardRenderer { constructor(canvas: HTMLCanvasElement); setLayout(l: GridLayout): void;
    setTheme(t: CardTheme): void; invalidate(): void; frame(view: ViewState, hovered: string | null): void; destroy(): void; }
  // camera.ts
  fitRect(r: { x: number; y: number; w: number; h: number }, margin: number): void;
  ```
- **Failing test first:** `lodFor` thresholds; `drawList` contains only visible cards, edges of
  visible cards' families, marks dimmed cards under a filter, and orders edges before cards;
  `fitRect` shows the whole rectangle with the margin and respects `MIN_ZOOM`/`MAX_ZOOM`.
- **Verify:** `L T U P`.

### Task 27. Explorer controller and the switch-over in main.ts

- **Files:** `src/ui/explorerApp.ts` (new controller, replaces `showExplorer` for new loads),
  `src/input/pointer.ts`, `src/input/keyboard.ts`, `src/main.ts`, `src/ui/loadFlow.ts`
  (`loadExplorer` instead of `loadDungeon`), `src/link/link.ts`, `tests/link/link.test.ts`,
  `tests/input/keyboard.test.ts`, `tests/ui/loadFlow.test.ts`, `e2e/smoke.spec.ts`,
  `e2e/explorer.spec.ts`.
- **Interfaces:**
  ```ts
  export function showCodeExplorer(
    root: HTMLElement,
    client: WorkerClient,
    layout: GridLayout,
    repoName: string,
    opts: {
      shareUrl(): string | null;
      isSnapshot: boolean;
      exportEnabled: boolean;
      exportSnapshot: (t: boolean) => Promise<{ filename: string; capped: boolean }>;
    },
    onMounted?: (api: ExplorerApi) => void,
  ): () => void;
  export function keyToCommand(e: { key: string; shiftKey: boolean }): Command | null; // §10.2 table
  // link.ts: LinkState becomes { src; lv: number; focus?: string; collapsed?: string[] }
  ```
  Pointer adapter: drag → `panBy`, click → `activate`, dblclick → `focusSelected`, wheel → `zoomAt`,
  two active pointers → `twoPointZoom` → `zoomAt` + `panBy`.
- **Failing test first:**
  - `keyToCommand`: arrows → `moveSelection`, Shift+arrows → `panBy`, `+`/`-`/`0`, Enter, Escape,
    Backspace, `/`, `?`, `f`; letters W/A/S/D map to nothing;
  - links: encode/decode `lv`, `focus`, `collapsed`; an old link with `seed`, `fog`, `gv`, `rooms`,
    `layout` decodes to the same source with those ignored and `lab` read as `collapsed`;
  - e2e `explorer.spec.ts` (fixture repo via `__lceLoadFixture`): cards visible (the accessible list
    names `src`, `docs`, `assets`); clicking a card selects it and the details show name, path, file
    count and type tags; Enter opens the file sheet; clicking a file chip opens details with the code;
    Escape walks back; wheel zooms; `0` fits all; the URL hash has `lv=1` and no `seed`.
  - `smoke.spec.ts` updated to the new home text.
- **Verify:** `L T U P`, `npx playwright test e2e/smoke.spec.ts e2e/explorer.spec.ts`.

### Task 28. File sheet and file details

- **Files:** `src/ui/sheet.ts`, `src/ui/details.ts`, `src/ui/panelsLogic.ts` (folder and file
  description text, keeps `sliceCode`, `clipLine`, `breadcrumbSegments`), `tests/ui/panelsLogic.test.ts`,
  `e2e/explorer.spec.ts`.
- **Interfaces:** `describeFolder(card: Card): DetailsText`, `describeFile(f, details): DetailsText`,
  `groupChips(files): { category: FileCategory; files: … }[]` (groups only above 30 files).
- **Failing test first:** unit: descriptions use "files", "folders", "collapsed", never game words;
  grouping threshold. E2E: sheet chips are ≥ 48 px tall (`boundingBox`); a collapsed folder's sheet
  says its contents are not listed; binary and snapshot-without-text files show the right notes.
- **Verify:** `L T U P`, `npx playwright test e2e/explorer.spec.ts`.

### Task 29. Legend, type filter and search

- **Files:** `src/ui/legend.ts`, `src/ui/searchOverlay.ts` (type filter chips, `type:` prefix),
  `src/ui/search.ts` (unchanged ranking), `tests/ui/search.test.ts`, `tests/ui/legend.test.ts`
  (pure parts: counts per category, `parseTypeQuery`), `e2e/explorer.spec.ts`.
- **Interfaces:** `parseTypeQuery(q: string): { categories: FileCategory[]; rest: string }`;
  `legendRows(layout): { category; label; tags: string[]; count: number }[]`.
- **Failing test first:** `type:ts foo` → `{ ["ts"], "foo" }`, unknown types are kept as text; legend
  counts sum to the repo's file count outside collapsed folders. E2E: toggling "TypeScript" in the
  legend shows the filter chip row and dims a docs-only card (check its accessible state
  `aria-disabled` or a `data-dim` attribute on the mirrored list item); search for a file focuses its
  folder and opens details.
- **Verify:** `L T U P`, `npx playwright test e2e/explorer.spec.ts`.

### Task 30. Touch, help and accessibility

- **Files:** `src/input/pointer.ts`, `src/ui/a11y.ts`, `src/ui/helpLogic.ts`, `src/ui/helpOverlay.ts`,
  `tests/ui/a11y.test.ts`, `tests/ui/help.test.ts`, `e2e/touch.spec.ts`.
- **Failing test first:** unit: help rows cover every row of §10.2 including the hand column; a11y
  items for a selected card list its neighbours and children, capped at 200 with the existing "and N
  more" behaviour (`a11y.ts:32`). E2E (`touch.spec.ts`, `hasTouch: true`, dispatching two-pointer
  events): two-finger spread zooms in, one-finger drag pans, a tap selects.
- **Verify:** `L T U P`, `npx playwright test e2e/touch.spec.ts`.

### Task 31. Snapshot v2

- **Files:** `src/ui/snapshot.ts`, `src/main.ts`, `tests/ui/snapshot.test.ts`, `e2e/snapshot.spec.ts`.
- **Interfaces:** `SNAPSHOT_VERSION = 2`; `Snapshot` without `seed`/`fog`/`options.layout`/`maxRooms`,
  with `layoutVersion` and `collapsedNames`; `parseSnapshotData` still reads v1 files (ignoring the
  dropped fields).
- **Failing test first:** v2 round trip; a v1 fixture parses; the built snapshot HTML contains no
  reference to `hands/` and the camera button is absent when `isSnapshot` (e2e: open the exported
  file, assert no "Turn on camera" button and no requests).
- **Verify:** `L T U P`, `npx playwright test e2e/snapshot.spec.ts`.

---

## Phase 6: hands in the explorer

### Task 32. Gestures drive the explorer

- **Files:** `src/hands/adapter.ts` (pure: `GestureEvent` → `Command`), `src/hands/handUi.ts` (cursor
  overlay canvas, hint bar, preview with landmarks, dominant-hand setting), `src/ui/explorerApp.ts`
  (wire camera → tracker → gestures → reduce), `src/main.ts` (`window.__lceInjectHands`, dev only),
  delete `src/hands/spike.ts` (its dev recorder button moves into `handUi.ts`), `tests/hands/adapter.test.ts`, `e2e/hands.spec.ts`.
- **Interfaces:**
  ```ts
  export function toCommands(
    e: GestureEvent,
    view: { w: number; h: number },
    box: ActiveBox,
  ): Command[];
  export function hintFor(state: { hovered: boolean; sheetOpen: boolean; mode: string }): string;
  declare global {
    interface Window {
      __lceInjectHands?: (frames: HandFrame[]) => Promise<void>;
    }
  }
  ```
- **Failing test first:** unit: `tap` → `activate` at the mapped point; `dragMove` → `panBy` with the
  sign that moves the content with the hand; `zoom` → `zoomAt`; `back` → `back`; `hintFor` texts.
  E2E `hands.spec.ts` (dev server, fixture repo, frames from `tests/helpers/handPose.ts` serialized
  into the page): a point sequence draws the hand cursor over the `src` card and it is highlighted;
  a pinch tap selects `src`, a second opens its sheet; a pinch drag pans (camera position changes);
  a two-hand spread zooms in; an open palm closes the sheet; a 400 ms gap hides the cursor; the hint
  bar text changes with context; the frame time stays under 33 ms during an injected 3 s drag
  (`performance` marks read back from the page).
- **Verify:** `L T U P`, `npx playwright test e2e/hands.spec.ts e2e/camera.spec.ts`.

---

## Phase 7: removal and hardening

### Task 33. Delete the dungeon and the 3D view

- **Files deleted:** everything listed under "Deleted" in §2.4, including `src/ui/app.ts`
  (`showExplorer`), the old worker requests (`generate`, `roomInterior`, `fileChamber`), re-exports
  left by tasks 16 and 18, `three` and `@types/three` from `package.json` and the lock file, the
  SwiftShader launch flags in `playwright.config.ts:10` (no WebGL left), `e2e/fog.spec.ts`,
  `e2e/layout.spec.ts`, `e2e/view3d.spec.ts` and their screenshots.
- **Failing test first:** `tests/build/noDungeon.test.ts`: none of the deleted module paths exist;
  `package.json` has no `three`; `src/core/types.ts` exports no `Dungeon` or `Room`. It fails until
  the deletions are done.
- **Verify:** `npm install` (lock file update only, no new packages), `L T U P E`.

### Task 34. Wording sweep

- **Files:** `tests/wording.test.ts`, and every string it flags (home, share notices, help, aria
  labels, README).
- **Failing test first:** scans string and template literals in `src/**/*.ts`, plus `index.html` and
  `README.md`, for the banned words of §10.5 (whole words, case-insensitive). Fails on today's
  `home.ts:43`, `home.ts:125`, `share.ts:25` ("seed") and others.
- **Verify:** `L T U P E`.

### Task 35. Privacy guarantees as tests

- **Files:** `e2e/camera.spec.ts`, `e2e/privacy.spec.ts`.
- **Failing test first:**
  - every network request made after "Turn on camera" (preview build, fake camera) is same-origin
    and under `hands/` or the tracker file; none carries a query string;
  - with the camera on, `localStorage`, `sessionStorage`, IndexedDB and the URL hash contain no
    landmark data after 5 s (compare before and after; only `lce.dominantHand` may change);
  - camera permission denied (context without the `camera` permission and without the fake-UI flag)
    shows the "Camera blocked" message and leaves mouse and keyboard working;
  - reloading the page starts with the camera off.
- **Verify:** `L T U P`, `npx playwright test e2e/camera.spec.ts e2e/privacy.spec.ts`.

### Task 36. Build check in CI

- **Files:** `scripts/check-dist.mjs`, `scripts/checkDist.mjs` (pure), `tests/build/checkDist.test.ts`,
  `.github/workflows/ci.yml` (run `npm run hands:pack` before build and `node scripts/check-dist.mjs`
  after it), `package.json` (`check:dist` script).
- **Interfaces:** `checkDist(listing: { path: string; size: number }[], indexHtml: string, modelSha: string): string[]` (list of problems; empty = ok).
- **Failing test first:** flags two linked scripts, a second CSS file, a missing model, a wrong model
  hash, any file referencing a CDN host; passes on a listing that matches §6.2.
- **Verify:** `L T U P`, `npm run build && npm run check:dist`.

### Task 37. End-to-end performance on a 5,000-file repo

- **Files:** `e2e/perf.spec.ts`, `e2e/fixture.ts` (`syntheticFiles(n)` producing paths and tiny
  contents in the shape of `tests/helpers/synthTree.ts`).
- **Failing test first:** load 5,000 synthetic files through `__lceLoadFixture`; time from the load
  call to the first card frame ≤ 1.5 s on CI (logged; spec target 300 ms after layout on a laptop);
  scripted 5 s pan and zoom through the full LOD range with no frame > 50 ms on CI (logged; spec
  target 16 ms); the same with injected hand frames at 30 fps.
- **Verify:** `npx playwright test e2e/perf.spec.ts` (thresholds are deliberately loose on CI; the
  logged numbers are compared with §12 by hand).

### Task 38. Docs ⛔

- **Gate:** owner reviews the screenshots and the README text.
- **Files:** `README.md` (what LCE is now, how to use hands, privacy: camera section, build: the hand
  pack, the CSP), `docs/spec-explorer.md` (replace every [unverified] the spike resolved; record
  final thresholds), `docs/media/` (new overview screenshot and demo; `scripts/record-gif.mjs`
  updated to the new UI), `e2e/__screens__/` refreshed.
- **Failing test first:** `tests/wording.test.ts` already covers `README.md`; add a check that the
  README mentions "camera" in its privacy section and no longer mentions "dungeon".
- **Verify:** `L T U P E`, `npm run build && npm run check:dist`.

---

## Task summary

| #   | Task                                          | Gate |
| --- | --------------------------------------------- | ---- |
| 1   | Branch and baseline                           | ⛔   |
| 2   | MediaPipe dependency and hand-pack script     | ⛔   |
| 3   | CSP as a tested constant                      |      |
| 4   | Tracker protocol and client with backpressure |      |
| 5   | Tracker worker                                |      |
| 6   | Camera control and spike cursor               |      |
| 7   | Spike check with a real webcam                | ⛔   |
| 8   | Synthetic hand poses                          |      |
| 9   | One Euro filter                               |      |
| 10  | Pose features and classification              |      |
| 11  | Gestures: cursor, freeze, hand lost           |      |
| 12  | Pinch tap and pinch drag                      |      |
| 13  | Two-hand pinch zoom (shared with touch)       |      |
| 14  | Open palm back, mapping to the screen         |      |
| 15  | Landmark recorder and recorded fixtures       |      |
| 16  | File categories                               |      |
| 17  | Neutral theme and file-type palette           |      |
| 18  | Folder model, collapsed folders, card stats   |      |
| 19  | Chain compaction                              |      |
| 20  | Grid layout                                   |      |
| 21  | Edge routing                                  |      |
| 22  | Hit testing and spatial navigation            |      |
| 23  | Worker: layouts, folder files, file details   |      |
| 24  | Layout performance tests                      |      |
| 25  | View state and command reducer                |      |
| 26  | Card renderer                                 |      |
| 27  | Explorer controller, switch-over, links       |      |
| 28  | File sheet and file details                   |      |
| 29  | Legend, type filter, search                   |      |
| 30  | Touch, help, accessibility                    |      |
| 31  | Snapshot v2                                   |      |
| 32  | Gestures drive the explorer                   |      |
| 33  | Delete the dungeon and the 3D view            |      |
| 34  | Wording sweep                                 |      |
| 35  | Privacy guarantees as tests                   |      |
| 36  | Build check in CI                             |      |
| 37  | End-to-end performance on 5,000 files         |      |
| 38  | Docs                                          | ⛔   |

Phases 2 and 3 do not depend on each other and can run in parallel once Phase 1 is done.

---

## Status (2026-12-15)

Done on `build/explorer`, in this order: tasks 1–6, 8–26, then 27–33 together (the dungeon was removed
in the same change that switched `main.ts`, instead of keeping both alive until task 33), then 34–38.
Deviations are recorded in [spec-explorer.md §16](spec-explorer.md#16-what-implementation-settled-2026-12-15).

Not done:

- **Task 7 (owner, real webcam).** Run `npm run build && npm run preview`, open the printed address,
  load a folder, press _Turn on camera_ and check: the cursor follows the index fingertip, mirrored;
  the fps and inference time (run `localStorage["lce.handsDebug"] = "1"` in the console first; a
  readout appears bottom left, also naming the hands MediaPipe sees); which hand it calls "Left" when
  you raise your right hand. Optionally
  record a few gestures with _Record 5 s_ (dev server) into `tests/fixtures/hands/`.
- **Task 38's gate (owner):** review the README and decide on new screenshots; `docs/media/` still
  holds the old dungeon images, which nothing links to any more.
