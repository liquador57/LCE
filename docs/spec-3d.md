# LCE: 3D view (spec)

Status: draft for approval, 2026-12-01. Extends `docs/spec.md`. Where the two disagree, this file wins for
the topics it covers.

## 1. Intent

The owner wants to see the dungeon as a real 3D space: walls stand up off the floor, and the camera can be
moved freely in x, y and z (turn, tilt, slide, zoom). It still opens looking straight down, like the
current map, so nothing feels unfamiliar on the first frame.

## 2. Goals

- A **3D view** of the current scene (overview or a room interior), switched on and off by:
  - a button in the bottom-right switch area, beside the layout switch, labelled "3D" (`aria-pressed`);
  - the key **`3`**.
- The 3D view starts with the camera straight overhead, centred on the player, at a height that shows
  about the same area the 2D view showed.
- **Camera controls** (mouse and touch):

  | Input                           | Does                                             |
  | ------------------------------- | ------------------------------------------------ |
  | Left-drag                       | orbit: turn around the focus point and tilt      |
  | Right-drag, or Shift+left-drag  | slide (pan) the focus point across the floor     |
  | Wheel / pinch                   | zoom toward the focus point                      |
  | Click on a tile (no drag)       | same as a 2D click: walk/jump/open, as today     |
  | Double-click                    | same as a 2D double-click                        |
  | `0` (zero)                      | reset the camera to straight overhead            |

  Tilt is limited so the camera never goes below the floor (polar angle 0 to about 80 degrees).
- **The player still walks the grid** with the arrow keys / WASD exactly as today. When the player
  moves, the focus point follows the player; the camera keeps its current angle and distance.
- **What is drawn:**
  - floor and corridor tiles as flat squares at height 0, coloured from the current theme;
  - wall tiles as blocks 1 tile high;
  - doors as wall-coloured frames with the door colour inside, at floor level (walkable);
  - shelves (in file chambers) as half-height blocks;
  - entities (chests, traps, lectern, stairs, etc.) as small upright billboards that always face the
    camera, painted with the same glyph art the 2D view uses;
  - the player as a billboard too, slightly larger;
  - room labels as HTML text placed over the canvas at each label's projected position, hidden when
    behind the camera or off screen, and hidden below the same zoom threshold as 2D.
- **Fog of war:** fogged tiles are not drawn at all (the void shows through), and entities and labels
  in fogged rooms are hidden, exactly as the 2D view hides them.
- **Themes:** default and high contrast both apply; switching theme recolours the 3D scene.
- **Light:** one soft overhead light plus ambient light, so wall tops and sides differ in shade and the
  height reads clearly. No shadows.
- **The choice persists** across scene changes (entering a room keeps 3D on) and across reloads
  (`localStorage`, best-effort).

## 3. Non-goals

- No first-person or free-flying camera.
- No change to the generator, layouts, scanner, links, fog rules, search or panels.
- The 3D state is not written into share links or snapshots (they open in 2D). A snapshot still contains
  the 3D code, so 3D can be switched on inside an opened snapshot.
- No textures, models or assets beyond what the code draws.

## 4. Anti-goals (would count as failure even if it "works")

- The 2D view gets slower, changes look, or breaks any existing test.
- Text in the 3D view is blurry or unreadable at normal zoom.
- The page stalls for more than about half a second when switching to 3D on a big repo (about 400 rooms).
- The camera can end up somewhere the user cannot get back from without reloading.

## 5. Constraints

- **Library:** `three` (pinned to an exact version), imported from `three` and
  `three/addons/controls/OrbitControls.js`. It is LCE's first runtime dependency; README and licence notes
  are updated.
- **One JS file:** the snapshot export inlines exactly one script, so the 3D code is bundled into the
  main file (no lazy-loaded chunk). The cost is a larger first download (about 150 KB more); a working
  single-file snapshot matters more.
- **CSP:** no `eval`, no web fonts, no remote assets. WebGL needs nothing extra from the CSP.
- **Determinism:** the generator is untouched; rendering may use anything.
- **No WebGL** (old GPU, blocked driver): the 3D button is disabled with the tooltip "3D needs WebGL,
  which this browser has turned off", and the 2D view stays.
- **Performance targets** (node_modules-sized scene, about 400 rooms):
  - building the 3D scene: under 500 ms;
  - steady frame rate while orbiting: smooth (60 fps on the dev machine);
  - idle: no redraw when nothing moved (same dirty-flag rule as 2D).
  Walls, floors and corridors are drawn with instanced meshes (one draw call per tile kind), not one
  mesh per tile.
- **Tests:** node unit tests for the pure parts (grid to instance lists, fog filtering, label
  projection maths, the toggle state); Playwright e2e for: toggle by button and by `3`, canvas is
  WebGL and not blank, click on a tile still walks, theme switch, fog hides a room, `0` resets the
  camera, toggling back restores the 2D view.

## 6. Approaches considered

1. **three.js with its orbit controls (chosen by the owner).** Standard, fast instanced drawing,
   ready-made orbit/pan/zoom with touch support. Cost: about 150 KB added, first dependency.
2. **Hand-written WebGL.** No dependency, smaller. Rejected: camera controls, lighting and instancing
   would all be written from scratch, several times the work with more room for rendering bugs.
3. **CSS 3D transforms.** Rejected: tens of thousands of tile elements make the browser crawl.

## 7. How it fits (decided)

- A new `Renderer3D` in `src/render/renderer3d.ts` with the same scene API as `Renderer`:
  `setScene`, `setOverlays`, `setPlayer`, `setFog`, `setTheme`, `invalidate`, `frame`, `destroy`,
  plus `pick(clientX, clientY): {x, y} | null` (ray from the camera to the floor plane) and
  `resetCamera()`.
- `app.ts` keeps one "active renderer". The 2D and 3D renderers each own their own `<canvas>`, stacked
  in the same place; only the active one is visible and receives pointer input. Switching hands the
  current scene, fog, theme and player to the newly active renderer.
- The minimap stays 2D. In 3D its viewport box marks the area around the focus point.

## 8. Left to the builder

- Exact light colours and intensities, wall side shading, billboard sizes.
- How glyph art is turned into textures (one small canvas texture per entity kind and tier is fine).
- Exact starting camera height (match the 2D view's visible area as closely as is simple).
- Whether to split pure helpers into their own file for testing.
