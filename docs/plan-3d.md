# 3D View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a switchable 3D view of the dungeon (raised walls, free orbit/slide/zoom camera starting straight overhead) beside the existing 2D map.

**Architecture:** A new `Renderer3D` (three.js) mirrors the 2D `Renderer`'s scene API. `app.ts` feeds every scene, fog, theme and player change to both renderers and runs only the active one's `frame()`. The 2D renderer, generator and data flow are untouched; pure 3D maths lives in `scene3d.ts` so node tests can cover it.

**Tech Stack:** TypeScript (strict, `noUncheckedIndexedAccess`), Vite 8, Vitest (node env), Playwright, three.js `0.187.0` (exact pin).

**Spec:** `docs/spec-3d.md`

## Global Constraints

- `three` pinned to exactly `0.187.0` in `dependencies`; imports only from `three` and `three/addons/controls/OrbitControls.js`.
- The production build still emits exactly one JS and one CSS asset (no lazy chunk); `e2e/snapshot.spec.ts` must pass unchanged.
- CSP unchanged: no `eval`, no web fonts, no remote assets.
- Generator files (`src/generator/**`) are not touched; golden hashes must not change.
- 2D view: no visual or behavioural change; every existing unit and e2e test passes.
- Keys: `3` toggles 3D, `0` resets the 3D camera. Button text "3D", `aria-pressed`, title "3D view (3)".
- No WebGL: button disabled, title exactly "3D needs WebGL, which this browser has turned off".
- Preference key in localStorage: `lce.view3d` with values `"on"` / `"off"`; storage errors are swallowed.
- Announcements: "3D view on" / "3D view off".
- Camera: FOV 45°, polar angle limited to 0–80°, no damping, redraw only when something changed.
- Tile → world: tile (x, y) has its centre at world (x + 0.5, 0, y + 0.5); y is up.
- Labels hidden below 12 px per tile (2D's `LABEL_MIN_ZOOM` 0.75 × `TILE_PX` 16).

## Review Focus

1. Window resize or devicePixelRatio change while in 3D: the canvas resizes and labels stay on their rooms. (Task 4 e2e: resize viewport in 3D, label still inside canvas bounds and over its room.)
2. Going down into a room and a file chamber in 3D, then back up: each level shows its own scene, the camera recentres on the player, fog returns on the overview. (Task 4 e2e.)
3. Switching layout (`v`) while in 3D rebuilds the explorer: 3D must come back on and the old WebGL context must be released; 20 switches in a row must not log "Too many active WebGL contexts". (Task 4 e2e.)
4. Clicking after orbiting to an angle must pick the tile under the cursor (ray to floor), not an overhead approximation. (Task 1 unit test with an angled ray.)
5. Theme switched while 3D is off, then 3D switched on: 3D uses the current theme. (Task 4 e2e.)

---

### Task 1: three dependency and pure 3D helpers

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/render/scene3d.ts`
- Test: `tests/render/scene3d.test.ts`

**Interfaces:**
- Consumes: `TileGrid`, `Tile` from `src/render/raster.ts`; `TILE_PX` from `src/render/camera.ts`.
- Produces:
  - `export type TileKind3D = "floor" | "corridor" | "wall" | "door" | "shelf";`
  - `export function tileInstances(grid: TileGrid, fog: Uint8Array | null): Record<TileKind3D, Int32Array>` — cell indices (`y * w + x`) per kind in ascending order; `Tile.Void` never listed; when `fog` is non-null, cells with `fog[i] === 0` are left out.
  - `export const FOV_DEG = 45;`
  - `export const LABEL_MIN_PX_PER_TILE = 12;`
  - `export function overheadDistance(tilesTall: number, fovDeg?: number): number` — `tilesTall / 2 / tan(fov / 2)`.
  - `export function pxPerTile(viewH: number, distance: number, fovDeg?: number): number` — `viewH / (2 * distance * tan(fov / 2))`.
  - `export type Vec3 = { x: number; y: number; z: number };`
  - `export function floorTile(origin: Vec3, dir: Vec3, w: number, h: number): { x: number; y: number } | null` — where the ray meets plane y = 0, floored to a tile; null if `dir.y >= 0` or the hit is outside `0..w-1 × 0..h-1`.

- [ ] **Step 1: Install three**

Run: `npm install --save-exact three@0.187.0 && npm install --save-dev --save-exact @types/three@0.187.0`
Expected: both appear in `package.json` with exact versions (if `@types/three@0.187.0` does not exist, use the newest `0.187.x` and ledger it).

- [ ] **Step 2: Write the failing tests** in `tests/render/scene3d.test.ts`:
  - `tileInstances lists each kind and skips void`: a 4×2 grid `[Wall, Floor, Door, Void, Corridor, Shelf, Floor, Wall]` → `wall: [0, 7]`, `floor: [1, 6]`, `door: [2]`, `corridor: [4]`, `shelf: [5]`.
  - `tileInstances leaves fogged cells out`: same grid, fog `[1,0,1,1,1,1,0,1]` → `floor: []`, `wall: [0, 7]`.
  - `overheadDistance and pxPerTile agree`: `pxPerTile(720, overheadDistance(720 / 16)) ≈ 16` (`toBeCloseTo(16, 6)`).
  - `floorTile straight down`: origin `(3.5, 10, 2.5)`, dir `(0, -1, 0)`, grid 10×10 → `{ x: 3, y: 2 }`.
  - `floorTile at an angle`: origin `(0, 10, 0)`, dir `(1, -2, 1)` → hit at `(5, 0, 5)` → `{ x: 5, y: 5 }`.
  - `floorTile misses`: dir `(0, 1, 0)` → null; dir `(0, 0, 1)` → null; origin `(50, 10, 50)` dir `(0, -1, 0)` on 10×10 → null.

- [ ] **Step 3: Run to see them fail**

Run: `npx vitest run tests/render/scene3d.test.ts`
Expected: FAIL, cannot resolve `src/render/scene3d`.

- [ ] **Step 4: Implement `src/render/scene3d.ts`** with the signatures above. No three import (plain maths).

- [ ] **Step 5: Run to see them pass**

Run: `npx vitest run tests/render/scene3d.test.ts`
Expected: 6 passed.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json src/render/scene3d.ts tests/render/scene3d.test.ts
git commit -m "feat(3d): add three and the pure 3D helpers"
```

---

### Task 2: 3D toggle, preference and keys

**Files:**
- Create: `src/ui/view3dControl.ts`
- Modify: `src/ui/explorer.ts` (KeyCommand + keyCommand), `src/ui/helpLogic.ts`
- Test: `tests/ui/view3dControl.test.ts`, the existing keyCommand test file (find it with `grep -rl keyCommand tests`), the existing help rows test if one asserts the row list

**Interfaces:**
- Produces:
  - `export function webglAvailable(): boolean` — true when a fresh canvas returns a `webgl2` context; false on any throw.
  - `export function load3dPref(storage?: Pick<Storage, "getItem"> | null): boolean` — `true` only for the stored value `"on"`; default storage is `globalThis.localStorage`, errors → false.
  - `export function save3dPref(on: boolean, storage?: Pick<Storage, "setItem"> | null): void` — errors swallowed.
  - `export function mount3dToggle(host: HTMLElement, initial: boolean, opts: { available: boolean; onChange(on: boolean): void }): { set(on: boolean): void }` — one `button.tool-btn.view3d-toggle` appended to `host`.
  - `KeyCommand` gains `{ type: "toggle"; what: "view3d" }` (added to the `what` union) and `{ type: "resetCamera" }`.
  - `keyCommand("3")` → `{ type: "toggle", what: "view3d" }`; `keyCommand("0")` → `{ type: "resetCamera" }`.
  - Help rows: `{ keys: ["3"], does: "Switch the 3D view on or off" }`, `{ keys: ["0"], does: "3D view: look straight down again" }`.

- [ ] **Step 1: Write the failing tests**
  - `load3dPref`: `"on"` → true; `"off"` → false; `null` → false; a storage whose `getItem` throws → false; `null` storage → false.
  - `save3dPref`: writes `"on"` / `"off"` under `lce.view3d`; a throwing `setItem` does not throw.
  - `keyCommand("3")` and `keyCommand("0")` as above; `keyCommand("4")` stays null.

- [ ] **Step 2: Run to see them fail**

Run: `npx vitest run tests/ui/view3dControl.test.ts tests/ui/explorer.test.ts`
Expected: FAIL (module missing / commands null).

- [ ] **Step 3: Implement** `view3dControl.ts`, the two key commands and the help rows. The button uses the Global Constraints' text, titles and `aria-pressed`; when `available` is false it is `disabled`. `app.ts` handling of the new commands comes in Task 4; until then `app.ts` must still compile (add no-op `case`s if the switch is exhaustive).

- [ ] **Step 4: Run to see them pass**

Run: `npx vitest run tests/ui`
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add src/ui/view3dControl.ts src/ui/explorer.ts src/ui/helpLogic.ts src/ui/app.ts tests/ui
git commit -m "feat(3d): 3D toggle, saved preference, 3 and 0 keys"
```

---

### Task 3: Renderer3D

**Files:**
- Create: `src/render/renderer3d.ts`

**Interfaces:**
- Consumes: `tileInstances`, `overheadDistance`, `pxPerTile`, `floorTile`, `FOV_DEG`, `LABEL_MIN_PX_PER_TILE` (Task 1); `Entity`, `Label` from `renderer.ts`; `GLYPHS`, `drawPlayer` from `glyphs.ts`; `Theme`.
- Produces:

```ts
export class Renderer3D {
  constructor(canvas: HTMLCanvasElement, labelLayer: HTMLElement);
  setScene(grid: TileGrid, entities: Entity[], labels: Label[]): void;
  setOverlays(entities: Entity[], labels: Label[]): void;
  setPlayer(x: number, y: number): void;        // the orbit target follows; angle and distance kept
  setFog(mask: Uint8Array | null): void;
  setTheme(t: Theme): void;
  invalidate(): void;
  frame(): void;                                 // draws only if dirty; rebuilds meshes lazily
  destroy(): void;                               // disposes geometries, materials, textures, controls,
                                                 // and calls renderer.forceContextLoss()
  pick(clientX: number, clientY: number): { x: number; y: number } | null;
  resetCamera(tilesTall: number): void;          // straight overhead over the target
  focusOn(x: number, y: number): void;           // move the orbit target to tile (x, y)
  zoomBy(factor: number): void;                  // factor > 1 = closer, like the 2D +/- keys
  readonly focus: { x: number; y: number };      // orbit target in tile coordinates
  onCameraChange: (() => void) | null;           // set by app.ts
}
```

How (decisions the builder must keep):
- `WebGLRenderer({ canvas, antialias: true })`, pixel ratio from `devicePixelRatio`, clear colour `theme.void`, size from a `ResizeObserver` on the canvas.
- One `InstancedMesh` per `TileKind3D` from `tileInstances(grid, fog)`: floor and corridor = 1×1 plane at y = 0; wall = 1×1×1 box (y 0–1); door = thin floor-level plate in `theme.door` with a wall-coloured border (a plate plus a slightly larger wall plate below is enough); shelf = 1×0.5×1 box. Lambert materials, one `AmbientLight` and one `DirectionalLight` from above at an angle.
- Scene data and fog only mark flags; meshes are (re)built inside `frame()` when flagged, so calls while 3D is hidden cost nothing.
- Entities and the player: `Sprite`s, one shared `CanvasTexture` + material per `kind:tier` drawn once with the 2D glyph functions at 64 px, rebuilt on theme change. Entities with fog are already filtered by app.ts (`setOverlays`).
- Labels: one absolutely positioned `div.label-3d` per label in `labelLayer`, repositioned in `frame()` by projecting world `(x, 0.5, y)`; `hidden` when behind the camera, off screen, or `pxPerTile(...) < LABEL_MIN_PX_PER_TILE`.
- `OrbitControls`: `enableDamping = false`, `screenSpacePanning = false`, `maxPolarAngle = 80°`, `minDistance = 3`, `maxDistance = 4000`, mouse LEFT = rotate, RIGHT = pan; its `change` event → `invalidate()` and `onCameraChange?.()`.
- `resetCamera`: position = target + `(0, overheadDistance(tilesTall), 0.001)` so screen-up is north (grid y decreasing), matching 2D.
- `pick`: build the ray with `Raycaster.setFromCamera`, pass origin/direction to `floorTile`.

- [ ] **Step 1: Implement `renderer3d.ts`** as above.
- [ ] **Step 2: Typecheck and lint**

Run: `npm run typecheck && npm run lint`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/render/renderer3d.ts
git commit -m "feat(3d): three.js renderer with orbit camera, instanced tiles, sprites and labels"
```

(Behaviour is proven by Task 4's e2e tests; WebGL cannot run in the node unit tests.)

---

### Task 4: Wire the 3D view into the explorer

**Files:**
- Modify: `src/ui/app.ts`, `src/styles.css`, `playwright.config.ts`, `README.md`
- Create: `e2e/view3d.spec.ts`

**Interfaces:**
- Consumes: Task 2's `mount3dToggle`, `load3dPref`, `save3dPref`, `webglAvailable`, the new key commands; Task 3's `Renderer3D`.

How (decisions to keep):
- The 3D canvas (`canvas.map-canvas.map-canvas-3d`) and `div.label-layer` are created the first time 3D turns on, inserted right after the 2D canvas. Only the active canvas is shown (`hidden` on the other), so only it gets pointer events.
- Every `renderer.setScene / setOverlays / setFog / setTheme / setPlayer` call in `app.ts` also goes to `r3d` when it exists (one small helper, not copy-paste at each site).
- The frame loop calls `frame()` on the active renderer only; `updateMinimap()` runs as now.
- `present()` and `follow()`: when `r3d` exists, `present()` calls `r3d.resetCamera(tilesTall)` where `tilesTall = camera.viewH / camera.scale` of the 2D camera; `follow()` relies on `setPlayer` moving the target.
- 3D pointer input: OrbitControls handles drags and the wheel; app adds pointerdown/pointerup on the 3D canvas with the same `CLICK_SLOP_PX` rule and dispatches `{ type: "click", ...r3d.pick(...) }`; `dblclick` dispatches the double click. A null pick does nothing.
- Keys: `zoom` → `r3d.zoomBy(factor)` when 3D is on; `toggle view3d` → `set3d(!on)`; `resetCamera` → `r3d.resetCamera(...)` when 3D is on, otherwise nothing.
- Minimap: in 3D, `r3d.onCameraChange` centres the 2D camera on `r3d.focus` (so the viewport box follows); a minimap click in 3D calls `r3d.focusOn(tile)`.
- `set3d(on)`: shows/hides canvases and the label layer, updates the button, saves the preference, says "3D view on" / "3D view off". On start, `load3dPref() && webglAvailable()` turns 3D on after the first `present()` (no announcement then, so the welcome / layout line stays).
- The toggle mounts in `panels.layer` beside the layout switch (left of it). The disposer calls `r3d.destroy()`.
- CSS: `.map-canvas-3d` reuses `.map-canvas`; `.label-layer { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }`; `.label-3d` matches the 2D label look (12px sans, theme text colour via a CSS variable set by `setTheme`, 72% black backdrop, centred). The status-line right padding grows if the extra button needs it.
- `playwright.config.ts`: both projects get `launchOptions: { args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] }` so headless Chromium has WebGL.

- [ ] **Step 1: Write `e2e/view3d.spec.ts`** (uses the same `loadFixture` helper as `layout.spec.ts`):
  - `3D toggle by button and key`: button "3D" visible, `aria-pressed=false`; click → `aria-pressed=true`, `canvas.map-canvas-3d` visible, 2D canvas hidden, status "3D view on"; key `3` → back to 2D, status "3D view off".
  - `3D canvas draws something`: in 3D, read pixels via `page.screenshot({ clip })` of the canvas centre area and assert more than one distinct colour (not blank).
  - `click still walks`: in 3D, press `0`, click a floor tile next to the player (compute its screen position from the canvas centre ± one tile using `pxPerTile`, or click the canvas centre after moving), assert the status line or player position changed as in the 2D click test.
  - `preference survives reload`: turn on, reload, load fixture → still 3D.
  - Review Focus 1: in 3D, `page.setViewportSize({ width: 900, height: 600 })`, then a visible `.label-3d` is inside the viewport.
  - Review Focus 2: in 3D, enter `src/util`, open a file, go up twice; each step has a visible 3D canvas and no page errors; with fog on, the overview shows fewer `.label-3d` than with fog off.
  - Review Focus 3: in 3D, press `v` 20 times; 3D is still on and no console message contains "Too many active WebGL contexts".
  - Review Focus 5: with 3D off, toggle high contrast, then turn 3D on; the label layer uses the high-contrast text colour.
  - Save `e2e/__screens__/view3d.png` after the first toggle.

- [ ] **Step 2: Run to see them fail**

Run: `npx playwright test e2e/view3d.spec.ts --project=chromium`
Expected: FAIL (no "3D" button).

- [ ] **Step 3: Implement the wiring, CSS and Playwright flags** as described.

- [ ] **Step 4: Run the new and old e2e suites**

Run: `npm run e2e`
Expected: all pass, including `snapshot.spec.ts` (still one JS + one CSS asset).

- [ ] **Step 5: Full check**

Run: `npm run lint && npm run typecheck && npm test && npm run build`
Expected: clean; unit count = previous 588 + the new tests.

- [ ] **Step 6: README**: a "3D view" subsection (button, `3`, `0`, mouse table from the spec), the key table rows, a "Dependencies" note naming three.js and its MIT licence, updated test counts.

- [ ] **Step 7: Commit**

```bash
git add src/ui/app.ts src/styles.css playwright.config.ts e2e/view3d.spec.ts e2e/__screens__/view3d.png README.md
git commit -m "feat(3d): switchable 3D view in the explorer"
```

---

### Task 5: Performance check on a big scene

**Files:**
- Create: `e2e/view3d-perf.spec.ts`

- [ ] **Step 1: Write the test**: build a synthetic repo of about 400 folders × 10 files in the page (same shape as `tests/generator/perf.test.ts` uses, passed to `__lceLoadFixture`), switch to 3D with `3`, and measure from the key press to the first drawn frame (`requestAnimationFrame` after `aria-pressed=true`). Log the time; assert under 1500 ms (headless SwiftShader is far slower than a GPU; the spec's 500 ms target is checked by hand in Step 3).
- [ ] **Step 2: Run it**

Run: `npx playwright test e2e/view3d-perf.spec.ts --project=chromium`
Expected: PASS, time printed.

- [ ] **Step 3: Hand check in the real app**: open the dev server in the browser pane, load a big folder, switch to 3D, orbit. Record build time and smoothness in the ledger. If the 500 ms target is missed, profile `frame()` and fix before finishing.
- [ ] **Step 4: Commit**

```bash
git add e2e/view3d-perf.spec.ts
git commit -m "test(3d): big-scene switch time"
```
