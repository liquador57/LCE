# LCE next version: a code explorer you drive with your hands

Status: draft for approval. Planning only: no product code has been written.
Companion plan: [plan-explorer.md](plan-explorer.md).

Conventions in this document:

- `path:line` points at the code as it is on `main` at `bd10f47`.
- **[unverified]** marks a claim about a library or browser that was not checked against official
  documentation while writing this. Claims about MediaPipe without that mark were checked against
  Google's MediaPipe documentation (developers.google.com/edge/mediapipe) on 2026-12-15.

---

## 1. Summary

LCE stops being a dungeon. It becomes a plain code explorer:

1. Every folder is a **card on a regular grid**. The placement is a pure, deterministic function of
   the folder tree, so the same repo always gives the same picture.
2. **Lines between cards** follow the real parent/child structure and are routed orthogonally in the
   gutters, so they never pass through a card and never cross each other.
3. Cards show the folder's name, path, file counts and a **breakdown of its files by type**. Every
   type has a colour that passes contrast checks _and_ a text tag, so colour is never the only cue.
4. You can drive it with **your hands through the webcam**: point to move a cursor, pinch to open,
   pinch and drag to pan, pinch with both hands to zoom, show an open palm to go back. Tracking runs
   on the device, in a Web Worker, with a locally bundled model. The camera is off until you click.
5. **Mouse, keyboard and touch remain a complete fallback.** Every hand gesture is just another
   source of the same commands.

There is no player, no walking, no fog, no rooms or corridors, and no game art or game wording.

---

## 2. Where the code is today

### 2.1 Branches: a correction to the brief

The brief says `build/3d` is not merged into `main`. In this checkout it is: `main`, `origin/main`
and `build/3d` all point at the same commit, `bd10f47 feat(3d): switchable 3D view in the explorer`
(`git rev-parse main build/3d` prints the same hash twice, and `git diff --stat main build/3d` is
empty). The three.js view is therefore already on `main`. See section 3 for what that changes.

### 2.2 The pipeline as it is

```
home.ts ──► main.ts ──► WorkerClient ──(postMessage)──► worker.ts ─► handler.ts
 (GitHub URL       run()      client.ts                       load: scanner/github.ts or
  or dropped                                                        scanner/local.ts
  folder)                                                     ─► normalize.ts → FileTree
                                                             generate:
                                                               folders.ts  buildFolderTree
                                                               cap.ts      capRooms (≤ 400 rooms)
                                                               place.ts    placeRooms → Dungeon
                                                             roomInterior / fileChamber:
                                                               interior.ts
          ◄──────────────── Dungeon ───────────────────────
showExplorer (ui/app.ts) ─► scenes.ts → raster.ts TileGrid ─► Renderer (2D canvas, chunks)
                                                           └► Renderer3D (three.js, optional)
  input: pointer, wheel, keyboard ─► explorer.ts step() (player state machine) ─► effects
```

- **Loading.** `main.ts:204` `run()` calls `loadDungeon` (`ui/loadFlow.ts:25`), which asks the worker
  to load a GitHub repo (`scanner/github.ts:144` `loadGithubTree`) or a local folder
  (`scanner/local.ts:59`, `:126`, `:219`), normalizes it (`scanner/normalize.ts:21`) and generates.
  The worker is bundled inline (`worker/client.ts:4-6`, `?worker&inline`) so a snapshot can be one
  HTML file.
- **Tree model.** `FileTree`/`FileNode` in `core/types.ts:17-25`. `buildFolderTree`
  (`generator/folders.ts:25`) turns it into a `FolderNode` tree with recursive totals; folders named
  in `DEFAULT_LABYRINTHS` (`core/labyrinths.ts:3`) keep their totals but hide their contents.
- **Generator.** `generate` (`generator/generate.ts:36`) runs `buildFolderTree` → `capRooms`
  (`generator/cap.ts:82`, merges small leaves until there are at most `maxRooms`, default 400 at
  `generate.ts:26`) → `placeRooms` (`generator/place.ts:352`, seeded "procedural" or tidy "down";
  "right" is "down" transposed at `generate.ts:63`). Output: `Dungeon` with rooms, doors and corridor
  tiles (`core/types.ts:36-54`). Room interiors and file chambers come from `generator/interior.ts:52`
  and `:149`.
- **2D renderer.** `render/renderer.ts:42` draws a `TileGrid` (`render/raster.ts:57`) in cached
  32×32-tile chunks (`renderer.ts:27-29`) through `Camera` (`render/camera.ts:15`, pure pan/zoom math,
  `MIN_ZOOM` 0.25 to `MAX_ZOOM` 4 at `camera.ts:10-11`). Glyphs (boss, trap, chest…) in
  `render/glyphs.ts:130`. Colours in `render/palette.ts:22` (canvas) and `:94` (page chrome).
- **3D renderer.** `render/renderer3d.ts:94` draws the same tile scene with three.js instanced meshes,
  sprites for entities and the player, and OrbitControls that own left-drag, right-drag and the wheel
  (`renderer3d.ts:14-16`). Pure helpers in `render/scene3d.ts`. Toggle and saved preference in
  `ui/view3dControl.ts:34-88`; wiring in `ui/app.ts:959-1010`.
- **Input.** All in `ui/app.ts`: single-pointer drag to pan and click to act (`app.ts:716-745`),
  wheel zoom around the cursor (`app.ts:747-757`), minimap click (`app.ts:809-821`), keyboard with
  its own repeat timer (`app.ts:826-916`). Keys map to commands in `ui/explorer.ts:286`
  (`keyCommand`); commands go through the pure player state machine `step` (`ui/explorer.ts:239`).
  There is no two-finger touch zoom today: only one pointer is tracked (`app.ts:714-738`).
- **Panels and overlays.** `ui/panels.ts:87`, breadcrumbs and code slicing in `ui/panelsLogic.ts:30`,
  `:61`, fuzzy search `ui/search.ts:110` with its overlay `ui/searchOverlay.ts:48`, screen-reader item
  lists `ui/a11y.ts:46-102`, help `ui/helpLogic.ts:10`, theme and high contrast `ui/theme.ts:55-101`,
  share link `link/link.ts:46`/`:98`, snapshot `ui/snapshot.ts:269-315`, content scan for line
  counts and TODOs `scanner/contentScan.ts:17`, symbol outline `outline/outline.ts:88`, file
  "signals" (boss/trap/monster/cobweb) `signals/signals.ts:103`.
- **Tests.** Vitest in Node (`vitest.config.ts:8`, no DOM), so DOM code is kept thin and tested
  end to end. Unit tests mirror `src/` under `tests/`. Generator tests include golden output,
  invariants and a 100k-file performance test (`tests/generator/perf.test.ts:5-16`, under 1.5 s).
  Playwright runs the dev server on 5180 and a production preview on 5181
  (`playwright.config.ts:21-45`); e2e loads the fixture repo through the dev-only hook
  `window.__lceLoadFixture` (`main.ts:361-377`, `e2e/view3d.spec.ts:5-13`).

### 2.3 Constraints that are enforced in code today

| Constraint                        | Where                                                                                                                                                                                                                                                           |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CSP (production only)             | `vite.config.ts:3-4`, injected by `productionCsp()` at `vite.config.ts:8-21`                                                                                                                                                                                    |
| One JS file and one CSS file      | `vite.config.ts:30-33` (`codeSplitting: false`); the reason is the snapshot, which inlines every `<script src>` and stylesheet of `index.html` (`ui/snapshot.ts:269-299`)                                                                                       |
| Worker inside the one JS file     | `worker/client.ts:4-6` (`?worker&inline`), classic format at `vite.config.ts:26-27`                                                                                                                                                                             |
| Snapshot CSP: no network at all   | `ui/snapshot.ts:21-22`                                                                                                                                                                                                                                          |
| No web fonts                      | system font stacks only (`styles.css:33-34`); no `@font-face` anywhere. Note: the CSP does not literally block fonts today (`default-src 'self'` would allow same-origin fonts). Section 6.3 adds `font-src 'none'` so the rule is enforced, not just followed. |
| Deterministic output              | key order fixed at `generate.ts:48-56`; code-unit path order `core/paths.ts:7`; prototype-free records `core/records.ts:6`                                                                                                                                      |
| No tokens, only public GitHub API | `scanner/github.ts:7-8`; README and `docs/spec.md:253` say "no token support"                                                                                                                                                                                   |

### 2.4 What survives, changes or is deleted

**Survives as is (or with wording only):**
`core/paths.ts`, `core/records.ts`, `core/format.ts`, `core/rng.ts` (test helpers use it),
`scanner/*` (GitHub, local, normalize, contentScan), `outline/*`, `worker/client.ts`,
`worker/safePost.ts`, `worker/worker.ts`, `render/camera.ts` (gains `fitRect` and animation helpers),
`render/chunkCache.ts` (kept only if profiling shows the card renderer needs it), `ui/search.ts`,
`ui/searchOverlay.ts`, `ui/theme.ts`, `ui/loadGate.ts`, `ui/scanFlow.ts`, `ui/scanUi.ts`,
`ui/share.ts` (wording), `ui/home.ts` (wording: `home.ts:43`, `:125` say "dungeon"),
`tests/helpers/synthTree.ts`, `tests/helpers/timing.ts`.

**Changes:**

| Module                                               | Change                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `core/types.ts`                                      | drop `Layout`, `Rect`-as-tiles, `Room`, `Dungeon` (`types.ts:31-54`); add `GridLayout`, `Card`, `Edge`                              |
| `core/labyrinths.ts`                                 | renamed `core/collapsed.ts` (`DEFAULT_COLLAPSED`, `isInCollapsed`); same list, same sealing rule                                    |
| `generator/folders.ts`                               | moves to `model/folders.ts`; `labyrinth` field renamed `collapsed`                                                                  |
| `signals/signals.ts`                                 | only `isTestFile` (`signals.ts:63`) survives, moved to `model/fileType.ts`; the rest (boss, trap, monster, cobweb, glow) is deleted |
| `worker/protocol.ts`, `worker/handler.ts`            | `generate`/`roomInterior`/`fileChamber` (`protocol.ts:16-18`, `handler.ts:410-480`) become `layout`, `folderFiles`, `fileDetails`   |
| `render/palette.ts`                                  | new neutral theme; adds the file-type palette; keeps `UI_COLORS` structure and its contrast test                                    |
| `ui/app.ts`                                          | rewritten as the explorer controller (cards, commands, hands); about 1,000 lines become smaller modules                             |
| `ui/panels.ts`, `ui/panelsLogic.ts`                  | details panel for folders and files; breadcrumbs, `sliceCode`, `clipLine` survive; legend and signal rows are replaced              |
| `ui/a11y.ts`, `ui/helpLogic.ts`, `ui/helpOverlay.ts` | new item lists and help text                                                                                                        |
| `link/link.ts`                                       | no seed, fog, rooms or layout; new version key; optional focus path                                                                 |
| `ui/snapshot.ts`, `main.ts`                          | snapshot format v2 without seed and fog; boot flow without "dungeon"                                                                |
| `vite.config.ts`                                     | CSP and the hand-tracking pack (section 6)                                                                                          |

**Deleted:** `generator/cap.ts`, `generator/place.ts`, `generator/interior.ts`,
`generator/generate.ts`, `render/raster.ts`, `render/glyphs.ts`, `render/renderer.ts` (replaced by
the card renderer), `render/minimap.ts`, `render/renderer3d.ts`, `render/scene3d.ts`, `ui/fog.ts`,
`ui/explorer.ts` (player state machine), `ui/scenes.ts`, `ui/layoutControl.ts`,
`ui/view3dControl.ts`, the `three` and `@types/three` dependencies, and their tests
(`tests/generator/{cap,generate,golden,interior,invariants,layouts,perf}.test.ts`,
`tests/render/{raster,minimap,scene3d}.test.ts`, `tests/signals/*`,
`tests/ui/{explorer,fog,scenes,layoutControl,view3dControl}.test.ts`) and e2e specs
(`e2e/fog.spec.ts`, `e2e/layout.spec.ts`, `e2e/view3d.spec.ts` and their screenshots). Old docs
(`docs/spec-3d.md`, `docs/plan-3d.md`, `docs/spec-layouts.md`, `docs/plan-layouts.md`) are kept as
history.

---

## 3. Base branch and the 3D view

**Base:** start a new branch, `build/explorer`, from `main`. Because `main` and `build/3d` are the
same commit (section 2.1), both choices give the same code; `main` is the integration branch, so the
new branch is cut from it.

**The 3D view does not survive.** Reason: everything it draws is what this version deletes. Its
instanced meshes, sprites and player exist to show walls, doors, entities and the player of the tile
dungeon (`render/renderer3d.ts:5-18`, `:122-130`), so with the dungeon gone there is nothing left for
it to render. (A second, smaller reason: its OrbitControls take over drag and wheel
(`renderer3d.ts:14-16`), which the hand and touch gestures also need.) Removing it also drops three.js
from the bundle. A 3D view of the card grid could come back later as its own feature.

---

## 4. Hand-tracking input

### 4.1 Library choice

**Recommendation: MediaPipe Tasks Vision, `HandLandmarker`, package `@mediapipe/tasks-vision`, pinned
to an exact version.**

| Option                                      | Landmarks                                                                                                  | Runs where                                        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MediaPipe Tasks Vision `HandLandmarker`** | 21 per hand, normalized `x, y, z`, plus world coordinates in metres and handedness `Left`/`Right` per hand | WASM (CPU or GPU delegate)                        | Maintained by Google. Web running modes are `IMAGE` and `VIDEO` (no live-stream mode on web: call `detectForVideo` per frame). Options `numHands` (default 1), `minHandDetectionConfidence`, `minHandPresenceConfidence`, `minTrackingConfidence` (defaults 0.5). Accepts `ImageBitmap`, `OffscreenCanvas`, `ImageData`, `HTMLVideoElement`. Google's own guidance is to run the blocking `VIDEO` calls in a Web Worker on web, and it documents self-hosting the runtime under a strict CSP. |
| MediaPipe `GestureRecognizer`               | same landmarks plus canned gestures                                                                        | WASM                                              | Canned set is `None, Closed_Fist, Open_Palm, Pointing_Up, Thumb_Down, Thumb_Up, Victory, ILoveYou`. No pinch, which is our core gesture, and a bigger model [unverified size]. We classify our gestures from landmarks ourselves instead.                                                                                                                                                                                                                                                     |
| Legacy `@mediapipe/hands` (solutions API)   | 21                                                                                                         | WASM                                              | Superseded by Tasks Vision [unverified: deprecation status].                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| TensorFlow.js `hand-pose-detection`         | 21                                                                                                         | tfjs WebGL/WASM backend, or the MediaPipe runtime | Adds the tfjs runtime on top of a model [unverified: size and maintenance status].                                                                                                                                                                                                                                                                                                                                                                                                            |
| Handtrack.js                                | bounding boxes only                                                                                        | tfjs                                              | No fingertips, so no pinch or pointing [unverified].                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ONNX Runtime Web + a third-party hand model | depends on model                                                                                           | WASM/WebGPU                                       | No first-party hand model; we would own the pre- and post-processing [unverified].                                                                                                                                                                                                                                                                                                                                                                                                            |

Why HandLandmarker: it gives exactly what the gesture set needs (fingertips, handedness, two hands),
it is the maintained option, it takes an `ImageBitmap` so it can run in a worker, and its docs cover
self-hosting under a CSP. Our gestures are geometric (pinch distance, extended fingers), so the
landmarks alone are enough and `GestureRecognizer` would add size without adding the gesture we need.

Settings: `runningMode: "VIDEO"`, `numHands: 2`, confidences at the 0.5 defaults to start, tuned in
the spike. Delegate: try `"GPU"` and fall back to `"CPU"`; whether the GPU delegate works inside a
worker was checked during implementation: it does (headless Chromium chose GPU through SwiftShader; `e2e/camera.spec.ts` reports the delegate).

### 4.2 Architecture

```
main thread                                              tracker worker (classic, same origin)
──────────────────────────────────────────────           ───────────────────────────────────────
[Camera button] ─► camera.ts: getUserMedia(640×480@30)
   <video> (hidden or small preview, mirrored)
   requestVideoFrameCallback ─► createImageBitmap ──(transfer)──► HandLandmarker.detectForVideo
   at most ONE frame in flight; newer frames                       (wasm + model loaded on first
   are dropped while the worker is busy                             start, from /hands/ on our origin)
                            ◄──── { t, hands: [{handedness, score, landmarks[21]}], inferMs } ────
gestures.ts (pure): filter → poses → state machine
   └► events: cursor, tap, dragStart/Move/End, zoom, back
mapping.ts (pure): events → Commands  ─────────────►  the same command reducer that mouse,
                                                       keyboard and touch use (section 11)
rAF loop: applies the latest commands, draws cards and the hand cursor
```

- **Frames cross to the worker as transferred `ImageBitmap`s** (zero copy) and are closed after
  inference. Pixels never touch the main thread's JS heap and are never stored.
- **Backpressure:** one frame in flight. If inference is slower than the camera, frames are dropped,
  never queued, so latency stays bounded.
- **Timestamps** passed to `detectForVideo` are `VideoFrameCallbackMetadata.mediaTime` in ms,
  strictly increasing (the task requires monotonic timestamps in `VIDEO` mode).
- **The tracker is a separate worker** from the data worker. The data worker stays as it is
  (inline, `worker/client.ts:4-6`); the tracker is its own file so its runtime is downloaded only
  when the camera is turned on (section 6).
- **Fallback if the spike finds the worker route blocked** (for example the runtime refuses to load
  in a worker; this did not happen, see section 16): run `detectForVideo` on the main thread, but only every other frame and
  only inside `requestVideoFrameCallback`, and accept a lower fps target. The spike decides; the
  rest of the design does not depend on where inference runs, because gestures consume `HandFrame`s
  from either source.

### 4.3 Data types

```ts
/** One landmark in normalized image coordinates: x, y in 0..1 (x NOT yet mirrored), z relative depth. */
type Lm = { x: number; y: number; z: number };
type HandSample = { handedness: "Left" | "Right"; score: number; landmarks: Lm[] /* length 21 */ };
/** One tracker result. `t` in ms, strictly increasing. Empty `hands` = no hand seen. */
type HandFrame = { t: number; hands: HandSample[] };
```

Landmark indices used below (from the Hand Landmarker model card, checked during implementation): 0 wrist; thumb 1–4 (4 tip); index 5–8 (5 MCP, 6 PIP, 8 tip);
middle 9–12 (9 MCP); ring 13–16; pinky 17–20. The spike's first recorded fixture confirms them.

### 4.4 Gesture table

All thresholds are relative to the hand's own size, `s = dist(lm0, lm9)` (wrist to middle-finger
MCP), so they work near and far from the camera. Starting values; the spike and fixtures tune them.

| Gesture                       | Pose definition                                                         | Confirmed when                                                                    | Action                                                                                                            | Mouse / keyboard / touch equivalent    |
| ----------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| **Point**                     | index extended; middle, ring, pinky curled (thumb ignored)              | 2 consecutive frames                                                              | cursor follows the index tip (8)                                                                                  | mouse move / arrow keys move selection |
| **Pinch tap**                 | pinch ratio `dist(4,8)/s` < 0.25 to enter, > 0.40 to leave (hysteresis) | enter held ≥ 60 ms (≥ 2 frames), released within 500 ms, cursor moved < 20 px     | **activate** at the cursor (folder: select, then open its file sheet on a second tap; file: open details)         | click / Enter / tap                    |
| **Pinch drag**                | pinch held                                                              | held > 500 ms **or** moved ≥ 20 px while pinched                                  | **pan** by the cursor delta; ends on release                                                                      | drag / Shift+arrows / one-finger drag  |
| **Two-hand pinch**            | both hands pinching                                                     | second hand's pinch begins within 300 ms of the first, or while the first is held | **zoom** by the ratio of the distance between the two pinch points, around their midpoint; changes < 2% ignored   | wheel / `+` `-` / two-finger pinch     |
| **Open palm**                 | all five fingers extended and spread (index tip to pinky tip > 1.2 s)   | held 400 ms (a ring fills around the cursor)                                      | **back** (close sheet → unfocus → parent folder); then needs the palm to drop for 300 ms before it can fire again | Escape / Backspace / back button       |
| (any other pose, e.g. a fist) | none of the above                                                       | immediately                                                                       | cursor **freezes** and dims: a "clutch" to reposition the hand without moving the cursor                          | n/a                                    |

A finger counts as extended when `dist(lm0, tip) > 1.15 × dist(lm0, pip)`; the thumb when
`dist(lm4, lm17) > 0.9 × s` [initial values, tuned with fixtures].

**Pinch jitter.** Closing a pinch pulls the index tip toward the thumb, which would drag the cursor
off the target just as you select it. The tap and the start of a drag therefore use the cursor
position from 80 ms **before** the pinch entered (kept in a short ring buffer), not the position at
the moment of the pinch.

### 4.5 Smoothing and filtering

- **One Euro filter** on the cursor (screen x and y separately), and on each pinch point used for
  zoom. Pure function `oneEuro(state, value, tMs, params)`. Starting params: `minCutoff = 1.0 Hz`,
  `beta = 0.007`, `dCutoff = 1.0 Hz`, tuned with recorded fixtures so a still hand moves the cursor by
  < 2 px and a fast sweep lags by < 1 frame.
- **Pose features are not smoothed;** they use hysteresis and the frame counts in 4.4 instead, which
  is easier to reason about and test.
- **Cursor mapping:** only a central box of the camera image is used, `x ∈ [0.2, 0.8]`,
  `y ∈ [0.15, 0.75]`, stretched to the viewport and clamped, so you do not have to reach the edge of
  the camera's view to reach the edge of the screen. x is mirrored, so moving your hand right moves
  the cursor right.
- **Target assistance:** when the cursor is within 24 px of a card, that card is "hovered" and a tap
  activates it even if the cursor is just outside. The hovered card is highlighted.
- **Semantic zoom for small targets:** if the hovered card is smaller than 48 px tall on screen, a tap
  zooms to it (focus) instead of opening it, so a hand never has to hit a tiny target.

### 4.6 Handedness

- Setting **Dominant hand: Right (default) / Left**, saved in `localStorage` (a preference, not data).
- With one hand visible, it drives the cursor whatever its handedness. With two hands visible, the
  dominant hand drives the cursor and the other only matters for two-hand zoom.
- MediaPipe reports handedness per hand as the **subject's** own hand (model card: not the viewer's).
  The mapping layer normalizes it once, from a recorded fixture, so the rest of the code can trust it.

### 4.7 When the hand is lost

- **Up to 300 ms without a hand:** keep the cursor where it was (no jump), keep any drag "held".
- **After 300 ms:** end a drag (the pan already applied stays), cancel a pending tap or palm hold,
  fade the cursor out, reset the One Euro filters.
- **Coming back:** the cursor reappears only after 2 consecutive frames with the hand, starting from
  the new position (no slide from the old one).
- **Tracking too slow** (median inference > 50 ms over 2 s): show "Hand tracking is slow on this
  device" in the hint bar; everything keeps working, just less smoothly.

### 4.8 On-screen feedback

- **Hand cursor:** a ring drawn on an overlay canvas above the cards. Hollow when pointing, filled
  when pinched, a filling arc during the open-palm hold, dimmed when frozen. Sized at least 24 px.
- **Gesture hint bar:** one line at the bottom, for example "Pinch to open · Pinch and drag to move
  · Open palm to go back", changing with context (a card hovered, a sheet open). Also announced to
  screen readers once per state change, not per frame.
- **Camera preview:** an optional 160×120 mirrored preview with the 21 landmarks drawn over it, in a
  corner. On by default while the camera is on (so you can see what it sees), with a "Hide preview"
  button.
- **Camera indicator:** see section 5.

### 4.9 Performance targets for tracking

| Metric                            | Target                                                                      | How it is measured                                        |
| --------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------- |
| Tracking rate                     | ≥ 30 fps on a mid-range laptop (4-core CPU from about 2021, integrated GPU) | worker reports `inferMs` per frame; dev overlay shows fps |
| Hand-to-cursor latency            | ≤ 100 ms (camera frame time to drawn cursor)                                | `mediaTime` vs the rAF that draws it                      |
| Main-thread cost per camera frame | ≤ 1 ms (bitmap + postMessage + gesture step)                                | `performance.measure` in the dev build                    |
| Render frame rate while tracking  | no frame over 33 ms during a 10 s pan with tracking on                      | Playwright trace on the 5,000-file synthetic repo         |
| First start (download + init)     | ≤ 3 s on a warm cache [estimate]                                            | timed from click to "Tracking" state                      |

Whether the mid-range target is reachable on CPU-only WASM is **[unverified]**; the spike measures
it before anything else is built.

---

## 5. Privacy and permissions

- **Off by default.** No camera code runs and no tracking file is downloaded until the user presses
  **Turn on camera**. That choice is never saved: every visit starts with the camera off.
- **Permission flow.** The click calls `getUserMedia({ video: { width: 640, height: 480, frameRate:
30, facingMode: "user" }, audio: false })`. Errors map to plain messages:
  - `NotAllowedError`: "Camera blocked. Allow it in your browser's site settings, or keep using
    mouse and keyboard."
  - `NotFoundError`: "No camera found."
  - `NotReadableError`: "The camera is in use by another app."
  - no `navigator.mediaDevices` or not a secure context: the button is disabled with the reason as
    its tooltip.
  - the tracking files fail to load: "Hand tracking could not start." The camera is stopped again.
- **Indicator.** While the camera is on, the toolbar shows a red-dot pill **"Camera on"** with a
  **Turn off** button next to it, always visible, never covered by sheets or overlays. Turning off
  stops every track (`track.stop()`), terminates the tracker worker and removes the preview.
- **Automatic off.** The camera also turns off when the page is hidden (`visibilitychange`), when the
  explorer is closed or replaced, and on `pagehide`. Coming back needs a new click.
- **Nothing leaves the browser.** Frames go from the camera to the tracker worker as transferred
  bitmaps and are closed after inference; landmarks go back to the main thread; neither is stored,
  logged, put in links or snapshots, or sent anywhere. The CSP (section 6.3) limits `connect-src` to our
  own origin plus the two GitHub hosts the app already uses, so even a bug could not upload a frame to
  a third party. An e2e test records every request while the camera is on and fails on any request
  other than the tracking files on our own origin.
- **Fixture recording** (dev builds only): a "Record 5 s of landmarks" button saves landmark numbers,
  never images, as a JSON download for tests. It does not exist in production builds.
- **Docs.** The README privacy section gets a "Camera" paragraph that says all of the above.

---

## 6. Build and CSP impact

### 6.1 The conflict

The "one JS file and one CSS file" rule exists because the snapshot export inlines every script and
stylesheet that `index.html` links (`ui/snapshot.ts:269-299`), and the inline data worker
(`worker/client.ts:4-6`) keeps the worker inside that one script. Hand tracking needs a WASM runtime
(a JS loader plus `.wasm` files) and a model file (`hand_landmarker.task`). Together these are many
megabytes (measured: 7.8 MB of model, 14.8 MB of WASM and a 156 KB tracker worker; 22 MB in all). Inlining them as base64 into the one JS file would make every page load parse tens of
megabytes even for users who never turn the camera on, and would still need a CSP change for WASM.

### 6.2 Resolution: a separate, lazily loaded "hand pack"

The rule changes, explicitly, from

> the build ships exactly one JS file and one CSS file

to

> **the app shell** ships exactly one JS file and one CSS file, and `index.html` links nothing else.
> Hand tracking is an **optional pack** in `dist/hands/` (tracker worker JS, MediaPipe's WASM loader
> and binaries, and the model), downloaded from our own origin only after the user turns the camera on.

- The snapshot keeps working unchanged: `buildSnapshotHtml` only inlines what `index.html` links, and
  the pack is not linked there.
- **Snapshots do not include hand tracking.** The camera button is hidden in a snapshot. A snapshot
  is opened from `file://`, where camera access is not expected to work anyway [unverified], and its
  CSP allows no network (`snapshot.ts:21-22`). The snapshot CSP stays as it is.
- The pack is produced at build time: `scripts/hands-pack.mjs` copies the WASM files from
  `node_modules/@mediapipe/tasks-vision/wasm/` (checked in 1.4.0) into
  `public/hands/wasm/`, and checks the model file `public/hands/hand_landmarker.task` against a pinned
  SHA-256. Vite copies `public/` into `dist/` as is. Nothing is fetched from a CDN, at build time or at
  run time; the runtime is pointed at our own path (`FilesetResolver.forVisionTasks("<base>/hands/wasm")`,
  model via `baseOptions.modelAssetPath`).
- **The model file is committed to the repo** (the repo is private; it is a single binary of a few
  megabytes) instead of downloaded during the build, so CI needs no network beyond npm. It is added
  once, by the owner, after checking its license (open question 1).
- A new check, `scripts/check-dist.mjs`, runs in CI after `npm run build` and fails if `index.html`
  links more than one script or stylesheet, if `dist/assets/` holds more than one `.js` and one
  `.css` outside the pack, or if a pack file is missing or its hash differs.

### 6.3 CSP changes

Current (`vite.config.ts:3-4`):

```
default-src 'self'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com;
img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:
```

New:

```
default-src 'self'; script-src 'self' 'wasm-unsafe-eval';
connect-src 'self' https://api.github.com https://raw.githubusercontent.com;
img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:;
font-src 'none'
```

- `script-src 'self' 'wasm-unsafe-eval'`: Google's MediaPipe web docs say a site with a CSP must allow
  `'wasm-unsafe-eval'` for WebAssembly and `'self'` (and `blob:`) in `script-src` and `worker-src`
  when self-hosting the runtime. `'self'` is what `default-src` already gave scripts. `blob:` is
  added to `script-src` only if the spike shows the runtime needs it.
  **Trade-off:** `'wasm-unsafe-eval'` lets any script that is already allowed to run compile
  WebAssembly. Scripts are still limited to our own origin, so the added risk is small, but it is a
  loosening and is called out here on purpose.
- `font-src 'none'`: new, and stricter than today. It turns "we don't use web fonts" into "the page
  cannot load web fonts".
- `connect-src` is unchanged: the tracker fetches the pack from `'self'`.
- Two CSP details were checked in the production preview build (`e2e/camera.spec.ts`): a same-origin
  dedicated worker is **not** governed by the page's meta CSP (so the tracker is started from a `blob:`
  URL, which is; section 16), and a `MediaStream` set through `video.srcObject` needs no `media-src`
  (no CSP violation is reported). Removing `'wasm-unsafe-eval'` breaks tracking, so the loosening is
  needed.

### 6.4 Dependencies

- Add `@mediapipe/tasks-vision` (runtime dependency, exact version pinned, Apache-2.0; 1.4.0 at the time of writing).
- Remove `three` and `@types/three` (`package.json` lines for `three` 0.187.0).
- No other new dependencies. The One Euro filter, gestures, layout and routing are our own code.

---

## 7. Grid layout

### 7.1 Model

```ts
type Card = {
  id: string; // folder path; "" for the root (kept as "" in data, shown as the repo name)
  label: string; // name, or the compacted chain "src/main/java" (7.3)
  path: string; // full path of the LAST folder in the chain
  depth: number; // depth of the first folder in the chain
  col: number;
  row: number; // grid cell of the card (integers)
  parent: string | null;
  collapsed: boolean; // node_modules and friends: totals only, contents sealed
  stats: CardStats; // section 10.1
};
type GridLayout = {
  layoutVersion: number;
  cards: Card[]; // sorted by id (comparePaths) for stable JSON
  edges: Edge[]; // section 8
  cols: number;
  rows: number;
};
```

Cell size in world units: card **240 × 136**, gutter **48** horizontally and **40** vertically, so a
cell is 288 × 176. (World units are CSS pixels at zoom 1, reusing `Camera`.)

### 7.2 Algorithm: shelf-packed tidy tree

The layout is computed bottom-up, iteratively (repos can nest thousands of levels; the current code
is iterative for the same reason, `folders.ts:23`). Every folder's subtree occupies a rectangle of
cells, its **block**:

1. **Leaf folder:** block 1 × 1, card at (0, 0).
2. **Folder F with children:**
   - Children are ordered by name in code-unit order (`comparePaths`). Collapsed folders sort with
     the others.
   - Each child block has size `(wᵢ, hᵢ)`. Choose a **shelf width**
     `T = max(maxᵢ wᵢ, ceil(sqrt(1.6 × Σ wᵢ·hᵢ)))`. That keeps blocks roughly 16:10, which fits a
     landscape screen.
   - Lay the children left to right on **shelves**. When the next child would pass `T` and the shelf
     is not empty, start a new shelf under the tallest block of the current one.
   - F's card sits at (0, 0). The shelves start at column 1 and row 1 (one column of indent, one row
     down). Column 0 below F's card is left empty: it is the **trunk lane** for F's edges.
   - Block size: `w = 1 + max shelf width`, `h = 1 + Σ shelf heights`.
3. **Positions** are the sum of block offsets from the root, computed top-down in a second pass.

Properties that tests check (invariants, like `tests/helpers/invariants.ts` today):

- No two cards share a cell. Every card is inside its parent's block and below and right of its parent.
- Blocks of siblings never overlap. Column 0 of a block, below its card, holds no card.
- Same `FolderNode` tree in → byte-identical `JSON.stringify(layout)` out (fixed key order, like
  `generate.ts:48-56`).
- Changing a file's size or a file's name does not move any card. Adding or removing a folder
  only moves cards that sort after it inside the same ancestor blocks.

### 7.3 Wide folders and deep trees

- **Wide folders** (hundreds of subfolders): shelf packing wraps them into a near-square block. 300
  leaf children give `T = ceil(sqrt(480)) = 22`, so 14 shelves of up to 22 cards instead of one row
  of 300.
- **Many files, few folders:** files are not cards, so a folder with 2,000 files is one card; its
  breakdown bar and the file sheet (section 10) show the files.
- **Deep trees:** each level costs one column and one row of indent. Two things keep that in check:
  - **Chain compaction:** a folder that has no files and exactly one subfolder is merged with that
    subfolder into one card labelled with the joined path (`src/main/java/com/acme`), like compact
    folders in code editors. Java-style trees lose most of their depth this way. The card's `id` is
    the last folder's path; the merged folders are listed in the card's details.
  - The indent is one cell per _visible_ level, so a 30-level chain that compacts to one card costs
    one column.
- **Collapsed folders** (`node_modules`, `dist`, `.git`…, list at `core/labyrinths.ts:3`) are one card
  each, marked "collapsed", with recursive totals and no children, exactly as sealed today
  (`handler.ts:442-444`, `:485-488`).
- **No room cap.** `capRooms`' 400 limit (`generate.ts:26`) existed because rooms were big tile
  areas. Cards are cheap and the renderer culls (section 12), so every folder gets a card. For very
  large repos (over 10,000 folders) the renderer's level of detail handles drawing; the layout itself
  is still exact.

### 7.4 Layout version

`LAYOUT_VERSION = 1` replaces `GENERATOR_VERSION` (`generate.ts:16`). Links and snapshots carry it.
Bump it whenever the same tree would give a different picture.

---

## 8. Edge routing

Edges come straight from `Card.parent`. For each parent F with children on shelves:

- **Trunk:** from the bottom centre of F's card straight down the trunk lane (column 0 of F's block,
  which holds no cards) to the gutter row above F's last shelf.
- **Bus:** for each shelf, a horizontal segment in the gutter row directly above that shelf, from
  the trunk to the centre of the shelf's rightmost child.
- **Drop:** from the bus straight down into the top centre of each child card on that shelf.

```ts
type Edge = { parent: string; child: string; points: [number, number][] }; // world units, orthogonal polyline
```

Why this never crosses a card or another family's line: a trunk runs in a lane that holds no card;
a bus runs in a gutter row between two shelves of the same parent, and grandchildren's own lines live
strictly inside their own blocks, below their own cards. Lines of one parent share the trunk and bus,
which is the usual org-chart look and reads as "these are siblings".

Tests (`tests/layout/edges.test.ts`): every segment is axis-aligned; no segment intersects the
interior of any card rectangle; segments of different parents never overlap or cross; each child has
exactly one edge; on the fixture repo the result equals a stored golden file.

Drawing: 1.5 px lines (screen px, constant under zoom) in the theme's edge colour, square joints.
Hovering or selecting a card draws its own edge to its parent and its children's edges in the accent
colour, so a family is easy to follow.

---

## 9. File-type palette

### 9.1 Categories

`categorize(path, ext): FileCategory` (pure, `model/fileType.ts`). First match wins:

1. **Tests:** `isTestFile(path)` (moved from `signals/signals.ts:63`; same rules: `*.test.*`,
   `*.spec.*`, `test_*`, `*_test`, `ATest`, or inside `test/ tests/ __tests__/ spec/ specs/`).
2. **Config:** dotfiles and known config names and extensions: `.gitignore`, `.editorconfig`,
   `.env*`, `*.config.*`, `tsconfig*.json`, `package.json`, `yaml/yml`, `toml`, `ini`, `cfg`, `conf`,
   `Dockerfile`, `Makefile`, lock files.
3. **By extension:**

| Category       | Extensions                                                                           | Tag shown                                      |
| -------------- | ------------------------------------------------------------------------------------ | ---------------------------------------------- |
| TypeScript     | ts, tsx, mts, cts                                                                    | `TS`, `TSX`… (the real extension, upper-cased) |
| JavaScript     | js, jsx, mjs, cjs                                                                    | `JS`                                           |
| Styles         | css, scss, sass, less, styl                                                          | `CSS`                                          |
| Markup         | html, htm, vue, svelte, xml                                                          | `HTML`                                         |
| JSON & data    | json, jsonc, csv, tsv, sql, graphql                                                  | `JSON`                                         |
| Docs           | md, markdown, mdx, txt, rst, adoc                                                    | `MD`                                           |
| Images & media | png, jpg, jpeg, gif, webp, svg, ico, avif, mp3, mp4, wav, woff/woff2/ttf (as assets) | `PNG`                                          |
| Other code     | py, go, rs, java, kt, c, h, cpp, cs, rb, php, swift, sh, ps1 …                       | `PY`                                           |
| Other          | anything else, including no extension                                                | `FILE` or the extension                        |

The **tag is always the file's own extension**, upper-cased (max 5 characters, then truncated with
"…"), so "TS" and "TSX" stay distinguishable inside one colour.

### 9.2 Colours

Neutral new theme (replacing the warm dungeon palette at `palette.ts:22-55` and `:94-133`): page
`#0f1115`, card `#1a1e26`, card border `#6b7486`, edges `#828ba0`, text `#eef0f4`, muted text
`#aab2c0`, swatch ink (text on a coloured pill) `#0f1115`.

| Category       | Default   | High contrast |
| -------------- | --------- | ------------- |
| TypeScript     | `#5aa9ff` | `#66b3ff`     |
| JavaScript     | `#f5d547` | `#ffe600`     |
| Styles         | `#c39bff` | `#d6b3ff`     |
| Markup         | `#ff9354` | `#ff9f5a`     |
| JSON & data    | `#d9b38c` | `#e6c49f`     |
| Docs           | `#a9b8cc` | `#cfd8e3`     |
| Images & media | `#ff7ab6` | `#ff8cc6`     |
| Config         | `#3dd6c6` | `#40f0dc`     |
| Tests          | `#7ddc5a` | `#8cf060`     |
| Other code     | `#ff7070` | `#ff8080`     |
| Other          | `#8f99aa` | `#b3b3b3`     |

Contrast, computed with the WCAG 2.x formula (the same one `tests/render/palette.test.ts:7-18` uses)
while writing this spec:

- Every category colour against the card background: ≥ 5.8:1 default, ≥ 8.6:1 high contrast
  (WCAG 1.4.11 needs 3:1 for graphical objects).
- Swatch ink `#0f1115` on every category colour (tag pills): ≥ 6.5:1 default (4.5:1 needed for text).
- Text on card 14.6:1, muted on card 7.8:1, card border on page 4.0:1, edges on page 5.5:1.

`tests/render/palette.test.ts` is extended to assert all of these, so a colour cannot regress.

**Colour is never the only cue.** Every coloured thing has a text tag next to it or inside it:
breakdown bar segments are labelled in the row of tags under the bar, file chips carry the extension
pill, and the legend lists colour, category name and example tags. Colour-blind users can rely on the
tags; similar hues (Tests and JavaScript, for example) are told apart by them.

### 9.3 Legend

A collapsible legend panel lists every category with swatch, name, example tags and the count of
files of that type in the repo. Each row is also a **filter toggle** (section 10.3).

---

## 10. Folder card and explorer UI

### 10.1 Card contents (at full detail)

```ts
type CardStats = {
  directFiles: number; // the folder's own files (all merged chain folders)
  subfolders: number; // child cards
  totalFiles: number;
  totalBytes: number; // recursive, like FolderNode.fileCount/bytes (folders.ts:13-14)
  byCategory: [FileCategory, number][]; // direct files per category, largest first, ties by category order
};
```

Computed in the data worker (`model/folderStats.ts`) and sent with the layout.

```
┌──────────────────────────────────────────┐
│ ui                                 [▸ 3] │   name (bold), number of subfolders
│ src/app/ui                               │   path (muted; long paths elided at the start: "…/app/ui")
│ 12 files · 348 in subtree · 84 KB        │   direct files · recursive files · recursive size
│ ████████████▒▒▒▒▒▒░░░░                   │   breakdown bar of the DIRECT files by category
│ [TS] 8  [CSS] 2  [MD] 1  +1 more         │   top 3 categories with tag and count
└──────────────────────────────────────────┘
```

- The breakdown counts **direct files** (the folder's own), because that is what the card is; the
  recursive total is in the third line. A folder with no direct files shows "No files of its own".
- Collapsed folder: name, path, "collapsed", recursive file count and size, no bar.
- Root card: the repo name, "(repository root)", totals for the whole repo.
- Text is drawn with the system UI font (`--lce-sans`, `styles.css:33`); nothing else is allowed.

**Level of detail** by on-screen card height `h`:

| `h`       | Drawn                                                               |
| --------- | ------------------------------------------------------------------- |
| ≥ 110 px  | everything above                                                    |
| 48–110 px | name and breakdown bar                                              |
| 16–48 px  | filled rectangle in the dominant category's colour, with an outline |
| < 16 px   | one dot per card; edges hidden                                      |

### 10.2 Interactions

| Action                           | Mouse                                   | Keyboard                               | Touch            | Hand                                                                                          |
| -------------------------------- | --------------------------------------- | -------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------- |
| Pan                              | drag                                    | Shift+arrows                           | one-finger drag  | pinch drag                                                                                    |
| Zoom                             | wheel, around cursor                    | `+` / `-`; `0` fits all                | two-finger pinch | two-hand pinch                                                                                |
| Move selection                   | hover                                   | arrows: nearest card in that direction | n/a              | point                                                                                         |
| Select folder                    | click                                   | arrows                                 | tap              | pinch tap                                                                                     |
| Focus folder (zoom to its block) | double-click, or `F`                    | `F`                                    | double-tap       | pinch tap on a card smaller than 48 px, or a second tap on the selected card's "Focus" button |
| Expand (file sheet)              | click the selected card again, or Enter | Enter                                  | tap again        | pinch tap on the selected card                                                                |
| Open file details                | click a file chip                       | arrows in the sheet + Enter            | tap              | pinch tap                                                                                     |
| Back                             | Escape, back button                     | Escape / Backspace                     | back button      | open palm                                                                                     |
| Search                           | `/` or the search button                | `/`                                    | search button    | pinch tap on the search button                                                                |
| Filter by type                   | legend rows                             | Tab to legend                          | tap              | pinch tap                                                                                     |
| Help                             | `?`                                     | `?`                                    | help button      | pinch tap                                                                                     |

**Back** unwinds one step of a small stack: file details → file sheet → focus → selection. It never
leaves the explorer.

**File sheet:** a panel anchored to the side of the screen listing the folder's direct files as
chips (extension pill, name, size), sorted by name, grouped by category if there are more than 30.
Chips are at least 48 px tall so a hand cursor can hit them.

**File details:** path, category and tag, size, last modified (local folders), line count and TODO
count from the content scan, and the symbol outline (`outline/outline.ts:88`) as a list; a code view
reusing `sliceCode`/`clipLine` (`panelsLogic.ts:45-61`). Collapsed folders' files cannot be opened
(the sealing rule stays).

### 10.3 Search and filter

- `/` opens the existing fuzzy search (`ui/search.ts:110`, `ui/searchOverlay.ts:48`) over folders and
  files (labyrinth/collapsed contents excluded, as today at `handler.ts:482-496`). Choosing a folder
  selects and focuses its card; choosing a file focuses its folder and opens the file details.
- **Type filter:** toggling categories in the legend dims cards with no direct file of the active
  categories to 25% opacity and hides non-matching chips in the file sheet. The filter is shown as a
  chip row under the toolbar ("Showing: TS, Tests · Clear"), so it is never invisible.
- Search can also be filtered by type: typing `type:ts` or picking a category chip in the overlay.

### 10.4 Target sizes

Every control the hand can reach (toolbar buttons, legend rows, chips, sheet rows, the camera
switch) is at least **48 × 48 CSS px** with at least 8 px between targets. Cards meet the size only
at sufficient zoom, which is why the semantic-zoom rule (4.5) exists.

### 10.5 Wording

No game words anywhere in the UI, help, notices or aria labels: no dungeon, room, corridor, door,
player, walk, fog, explore-as-in-reveal, labyrinth, boss, trap, monster, chest, cobweb, lectern,
chamber, seed, reroll. A unit test scans `src/` string literals for these words (with an allowlist
for code identifiers that are about to be renamed, which must be empty at the end).

---

## 11. Fallback input and the command layer

All input sources produce the same commands, handled by one pure reducer:

```ts
type Command =
  | { type: "hover"; x: number; y: number } // screen px
  | { type: "activate"; x: number; y: number } // click / tap / pinch tap
  | { type: "activateSelected" } // Enter
  | { type: "panBy"; dx: number; dy: number }
  | { type: "zoomAt"; x: number; y: number; factor: number }
  | { type: "fitAll" }
  | { type: "focusSelected" }
  | { type: "moveSelection"; dir: "up" | "down" | "left" | "right" }
  | { type: "back" }
  | { type: "openSearch" }
  | { type: "toggleLegend" }
  | { type: "toggleType"; category: FileCategory }
  | { type: "openHelp" };

function reduce(
  state: ViewState,
  cmd: Command,
  ctx: ViewCtx,
): { state: ViewState; effects: Effect[] };
```

- Mouse and keyboard adapters replace `app.ts:716-916`. Keyboard repeat for Shift+arrows panning
  reuses today's timer approach (`app.ts:826-846`).
- **Touch gets real two-finger zoom** through the same pure `twoPointZoom(prevA, prevB, a, b)` helper
  that the two-hand pinch uses.
- The hand adapter only produces `hover`, `activate`, `panBy`, `zoomAt` and `back`. Everything else
  it reaches by "clicking" buttons with `activate`. So there is no action that only hands can do, and
  none that hands cannot do.
- Screen readers: an off-screen list of the selected card's neighbours and the open sheet's files,
  built like `ui/a11y.ts` today (`MAX_ITEMS` 200 at `a11y.ts:27`), plus `aria-live` announcements for
  selection, focus, sheet and camera state.

---

## 12. Performance targets (repo of about 5,000 files)

The synthetic tree helper (`tests/helpers/synthTree.ts`) makes about one folder per 12 files, so
5,000 files is roughly 420 folders, about 380 cards after chain compaction.

| Step                               | Target                                                                        | Where it runs   | Test                                             |
| ---------------------------------- | ----------------------------------------------------------------------------- | --------------- | ------------------------------------------------ |
| Normalize + folder tree + stats    | ≤ 30 ms                                                                       | data worker     | unit perf test                                   |
| Grid layout + edges                | ≤ 20 ms for 5k files; ≤ 1.5 s for 100k files (today's bar, `perf.test.ts:15`) | data worker     | unit perf test                                   |
| Layout message to main thread      | ≤ 200 KB structured clone                                                     | worker → main   | unit test on the payload size                    |
| First frame after the tree arrives | ≤ 300 ms after layout returns                                                 | main            | e2e timing                                       |
| Pan / zoom with mouse              | 60 fps; frame work ≤ 8 ms at 1280×720, all LOD levels                         | main, Canvas 2D | e2e frame timing (generous CI threshold, logged) |
| Pan / zoom with tracking on        | no frame over 33 ms (section 4.9)                                             | main + tracker  | e2e with injected landmarks                      |
| Memory                             | ≤ 150 MB extra while tracking [estimate]                                      | both workers    | measured in the spike, not enforced              |

Rendering: Canvas 2D through `Camera`. Visible cards are found from the grid in O(visible) (cell
range from the camera rectangle), never by scanning all cards. Text measurement is cached per card
label. If profiling shows the 8 ms budget is missed at full detail, cards at the full-detail level are
cached as bitmaps per card (the `chunkCache.ts` idea, per card instead of per tile chunk).

---

## 13. What is removed (user-visible)

- The player, walking (WASD/arrows), interacting with cells, entering rooms and file chambers.
- Fog of war and its saved exploration progress (`localStorage` key from `fog.ts:18`; the old keys
  are left alone, not migrated).
- Rooms, doors, corridors, labyrinth mazes, the three layouts (procedural, down, right) and the `v`
  key, seeds and Reroll, the room limit (`rooms=`).
- Game glyphs and signals: boss, trap, monster, chest, ghost/cobweb, glow, lectern; their legend.
- The minimap.
- The 3D view, its toggle and the `3` and `0` keys (`0` is reused for "fit all").
- Game wording on the home screen ("Turn a repository into a dungeon…", `home.ts:125`;
  "Building dungeon…", `home.ts:43`), and notices about the generator and seeds (`share.ts:8`, `:25`).
- Old share links (`#src=…&seed=…&fog=…&gv=…`) still open the right repo: the decoder accepts and
  ignores `seed`, `fog`, `gv`, `rooms`, `layout`; `lab` is still honoured as the collapsed list.

---

## 14. Testing approach

- **Pure logic first.** Layout, routing, categories, stats, palette contrast, One Euro filter, pose
  classification, the gesture state machine, mapping and the command reducer are all pure and
  unit-tested in Node.
- **Landmark fixtures, not a camera.** `tests/helpers/handPose.ts` builds synthetic 21-point hands
  (point, pinch, open palm, fist) at any position, scale and handedness, with seeded noise
  (`core/rng.ts`), and strings them into timed `HandFrame` sequences. Recorded sequences from the dev
  recorder (section 5) are added as `tests/fixtures/hands/*.json` once the owner records them;
  synthetic ones are enough to start.
- **E2E without a real camera**, two ways:
  1. **Injected landmarks** (most tests): a dev-only hook `window.__lceInjectHands(frames)`, like
     `__lceLoadFixture` (`main.ts:361-377`), feeds `HandFrame`s straight into the gesture pipeline,
     skipping camera and tracker. Tests for cursor, tap, drag, zoom, back and hand loss.
  2. **Chromium's fake camera** (camera and privacy tests): launch flags
     `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream` and the `camera` permission
     on the context, against the **production preview** (port 5181, `playwright.config.ts:27-31`) so
     the real CSP and the real hand pack are used. These check the button, the indicator, turning off,
     auto-off on hide, the tracker reaching "ready", no CSP violations in the console, and no
     disallowed network requests. The fake stream shows a test pattern, not a hand, so they assert
     "no hand detected" rather than gestures [unverified: exact fake-stream content].
     `--use-file-for-fake-video-capture=<file>.y4m` with a short recording of a hand would allow a
     true end-to-end gesture test; that needs a recording from the owner (open question 4).

---

## 15. Open questions

1. **Model license and provenance.** OK to commit `hand_landmarker.task` (downloaded once by you from
   Google's official source, with its SHA-256 pinned in the repo)? I have not checked its license
   terms; settled: Apache-2.0 per Google's model card, see `public/hands/MODEL.md`.
2. **CSP loosening.** Accept `'wasm-unsafe-eval'` in `script-src` (section 6.3)? Without it, in-browser
   WASM hand tracking is not possible under the CSP.
3. **Rule change.** Accept "one JS + one CSS for the app shell, plus an optional lazily loaded hand
   pack" in place of "exactly one JS and one CSS file" (section 6.2)?
4. **Recorded fixtures.** Will you record a few seconds of landmarks (numbers only) and, optionally, a
   short `.y4m` clip of your hand for a true end-to-end gesture test? Everything works without them;
   they make the thresholds more trustworthy.
5. **Branch.** The brief says `build/3d` is unmerged, but `main` already contains it (section 2.1).
   Was that intended, or should `main` be rewound before this work starts? The plan assumes `main`
   stays as it is and the 3D code is removed on the new branch.
6. **Content scan.** Keep the TODO and line-count scan for the file details panel (it is not in the
   brief, but it is cheap and already built), or drop it to simplify?

---

## 16. What implementation settled (2026-12-15)

The plan was carried out on `build/explorer`. Where the result differs from the text above, this
section wins.

- **The tracker worker starts from a `blob:` URL.** A worker loaded from its own URL is governed by its
  own response headers, not by the page's `<meta>` CSP, and static hosts send none: the first spike
  tracked happily with `'wasm-unsafe-eval'` removed from the page policy, meaning the worker had no
  policy at all. Production now fetches the built worker and starts it from a blob, which inherits the
  page's CSP; `e2e/camera.spec.ts` proves tracking fails without `'wasm-unsafe-eval'`, so the policy is
  both needed and in force. The dev server still starts it as a module worker (no CSP in dev).
- **Two runtimes in `public/hands/wasm/`.** The dev server serves workers as ES modules, which need
  MediaPipe's module loader; builds use the classic one. A Vite plugin drops the module variant from
  `dist/`, and `npm run check:dist` fails if it ever ships.
- **One Euro values** are `minCutoff 0.5 Hz, beta 0.01, dCutoff 1 Hz` (picked by
  `tests/hands/oneEuro.test.ts`: ±3 px of still-hand jitter becomes about 1.5 px, a 1,000 px/s sweep
  lags about 11 px). Pose thresholds stayed at the starting values; they pass synthetic hands at three
  distances, both sides and ±30° of tilt, with seeded noise.
- **Hand taps off the map press the control under the cursor** (any button, list item or search
  result), so the toolbar, legend, file list and search need no gesture of their own.
- **The background content scan was dropped.** Line and TODO counts are computed when a file is opened
  and kept for snapshot export; open question 6 is settled that way.
- **Snapshot file names** use the export date instead of the seed (`lce-<root>-<YYYY-MM-DD>.html`).
- **Measured** (this machine, dev server, headless Chromium): 5,000 files lay out in about 11 ms
  (377 cards) and the explorer is up 269 ms after the folder is handed over; pan and zoom through every
  level of detail run at a p95 of 16.8 ms per frame. 100,000 files lay out in about 0.3 s.
- **Still open: a real webcam.** Everything above ran against Chromium's fake camera or synthetic
  landmarks. Plan task 7 (the owner checks a real hand, reports fps and which hand MediaPipe calls
  "Left") has not been done, and the gesture thresholds have not been tuned on recorded real hands.
