# Layout modes and clean corridors: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add two seed-free "direct" tree layouts (top-down and left-to-right) next to the procedural layout. The user switches between them from the toolbar, the `v` key and the share link. In every layout, corridors keep 1 tile off room walls and never cross.

**Architecture:**

- A new pure module `src/generator/direct.ts` lays out the capped room groups as a tidy tree.
- `place.ts` gets a halo-aware, self-blocking corridor router.
- `generate()` dispatches on `GenOptions.layout`.
- Interiors take the layout too.
- The UI adds a radiogroup and a key, regenerates in the worker on change, and writes `layout=` into the link and the snapshot options.
- A shared test helper checks the corridor invariants for every layout.

**Tech Stack:** TypeScript 6 strict (noUncheckedIndexedAccess), Vite 8, Vitest 5, Playwright, Canvas 2D; no runtime deps.

**Spec:** `docs/spec-layouts.md`, which extends `docs/spec.md`.

## Global Constraints

- Determinism: no `Math.random`, `Date.now`, `localeCompare` or `Intl.Collator` in `src/core`, `src/generator`, `src/link`, `src/signals`, `src/outline` or `src/scanner/normalize.ts` (the ESLint rule enforces this). Sort with `comparePaths`. Seeded choices go through `deriveRng(seed, label)`.
- The direct layouts never read the seed.
- `GENERATOR_VERSION = 2`.
- `Dungeon` key order (JSON byte-stable): `generatorVersion, seed, layout, rooms, corridors, bounds, stats`.
- Link key order: `src, seed, fog, gv, layout, rooms, lab`. `layout` is written only for `down` or `right`.
- Layout key: `v`. (`l` is the legend key.)
- Constants: `SIB_GAP = 3`, `LEVEL_GAP = 5`, the bus row is 2 tiles past the parent's wall, the procedural gap is `rng.int(3, 5)`, the `RectIndex` margin is 2, and `SEARCH_PAD = 10`.
- Comment new code for a reader new to TypeScript and game layout, matching the existing file-header style.
- Every commit passes `npm run lint && npm run typecheck && npm test`. Prettier is clean for `src tests e2e scripts`.

## Review Focus

1. **Single-folder repo** (only `/` and no children): every layout yields 1 room and 0 corridors, and the invariants hold. Test in Task 4 (`placeDirect`) and Task 3 (procedural).
2. **Very wide fan-out** (one folder with 30+ subfolders): direct `down` stays one row, and the shared-trunk corridors pass the overlap rule. Random-tree sweep in Task 4 with fan-out up to 30, plus a dedicated 40-child test.
3. **Capped repo** (`rooms=` small, so merged groups): the direct layout uses the capped groups' parent links, not raw folders. Test in Task 4 using `generate(…, {maxRooms: 5, layout:"down"})`.
4. **Layout switch while inside a room or file**: the switch must not crash. The player returns to the overview centred on the current room. Unit test in Task 6 (logic) and e2e in Task 6.
5. **Old link without `layout`** opens procedural, and a link with `layout=diagonal` shows the error. Link tests in Task 1.

---

### Task 1: `Layout` type and link parameter

**Files:**

- Modify: `src/core/types.ts`, `src/link/link.ts`
- Test: `tests/link/link.test.ts`

**Interfaces:**

- Produces: `export type Layout = "procedural" | "down" | "right"` (types.ts). `LinkState` gains `layout?: "down" | "right"`; absent means procedural.

- [ ] **Step 1: Write the failing tests** in `tests/link/link.test.ts`:
  - `encodeLink({...base, layout: "down"})` contains `&gv=1&layout=down`, and `layout` comes before `rooms=` when both are present.
  - `encodeLink(base)` has no `layout`.
  - `decodeLink(encodeLink(s))` deep-equals `s` for `layout` set to `down`, `right` and absent.
  - `decodeLink("#src=local&seed=a&fog=0&gv=2&layout=diagonal")` equals `{ error: "The link's layout must be down or right." }`.
  - `layout=procedural` gives the same error. Procedural is spelled by omitting the key.
- [ ] **Step 2: Run** `npx vitest run tests/link`. Expected: the new tests fail.
- [ ] **Step 3: Implement.**
  - Add `Layout` to types.ts.
  - Add `layout?` to `LinkState`.
  - Encode it after `gv`, decode it after `gv`.
  - Update the format comment at the top of link.ts.
- [ ] **Step 4: Run** `npx vitest run tests/link`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(link): layout parameter`.

### Task 2: Corridor invariant checker (test helper)

**Files:**

- Create: `tests/helpers/invariants.ts`
- Test: `tests/generator/invariants.test.ts`

**Interfaces:**

- Consumes: `Dungeon` and `RoomInterior` (existing types).
- Produces:
  - `checkCorridors(d: Dungeon): string[]` implements spec §7: the halo, overlap, inside and shape rules. Each violation is one human-readable string naming the corridor (`from→to`) and the tile.
  - `checkInterior(i: RoomInterior): string[]` applies the halo and inside rules to the hall and chambers. The walkable cells are each chamber's vestibule cell and the hall, and no walkable cell outside the hall may touch a chamber wall except next to its door.
- Door out-tile: the tile 1 step outward from the door, perpendicular to the wall it sits on. Work out the wall from the door's position on the rect edge.

- [ ] **Step 1: Write tests** on hand-built `Dungeon` literals (2–3 rooms) with ASCII sketches in comments:
  - A clean dungeon gives `[]`.
  - A corridor tile beside a wall that is not at its door gives exactly 1 violation mentioning `halo`.
  - Two corridors from different parents sharing a tile give 1 `overlap`.
  - Two corridors from the same parent sharing a tile give `[]`.
  - A corridor tile inside a rect gives an `inside` violation.
  - A gap in a corridor path gives a `shape` violation.
- [ ] **Step 2: Run** `npx vitest run tests/generator/invariants.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the helper. Use a `Map<number, …>` keyed by `y * W + x` for speed, because the 100k sweep calls it often.
- [ ] **Step 4: Run.** Expected: PASS.
- [ ] **Step 5: Commit:** `test: corridor invariant checker`.

### Task 3: Clean procedural corridors and generator v2

**Files:**

- Modify: `src/generator/place.ts`, `src/generator/generate.ts`, `src/core/types.ts`
- Tests: `tests/generator/generate.test.ts`, `tests/generator/golden.test.ts`, new `tests/generator/corridors.test.ts`

**Interfaces:**

- Consumes: `Layout` (Task 1) and `checkCorridors` (Task 2).
- Produces:
  - `GenOptions` gains `layout: Layout`, and `DEFAULT_OPTIONS.layout = "procedural"`.
  - `Dungeon` gains `layout: Layout` and `stats: { corridorCrossings: number }`, in the key order from Global Constraints.
  - `placeRooms(groups, seed)` now returns `{ rooms, corridors, bounds, crossings: number }`. `generate` maps `crossings` into `stats`.
  - `GENERATOR_VERSION = 2`.

- [ ] **Step 1: Write failing tests** in `tests/generator/corridors.test.ts`:
  - `checkCorridors(generate(fixtureTree, "kestrel-41"))` is `[]` and `stats.corridorCrossings === 0`.
  - Sweep: for i in 0..199, `generate(makeSyntheticTree(n_i, "sweep-"+i), "s"+i)`, with `n_i` drawn from 1..5000 by a fixed formula such as `1 + (i * 397) % 5000`. Assert:
    - Every violation is an `overlap`; no `halo`, `inside` or `shape` violations.
    - The overlap count is 0 whenever `stats.corridorCrossings === 0`.
    - The sum of crossings is ≤ 1% of the total corridors.
  - A single-folder tree gives 1 room, 0 corridors and `[]`.
  - `generate(...).layout === "procedural"` and `generatorVersion === 2`.
- [ ] **Step 2: Run** `npx vitest run tests/generator`. Expected: the new tests fail, with halo violations on the current router.
- [ ] **Step 3: Implement in `place.ts`** (spec §5):
  - Gap `rng.int(3, 5)`.
  - `isFree` margin of 2.
  - `SEARCH_PAD = 10`.
  - Router: block room tiles plus a 1-tile halo. Unblock the corridor's two out-tiles before each route and re-block them after.
  - After each successful route, block the path tiles and their 4-neighbours.
  - If both BFS passes fail, retry with only rooms and halo blocked (ignoring earlier corridors) and count it in `crossings`.
  - Keep the N, E, S, W tie order.
  - Update the file header comment to describe the new rules.
- [ ] **Step 4: Update `generate.ts`** (version, `layout`, `stats`) and its header comment. Re-pin `tests/generator/golden.test.ts`:
  - Keep the `mulberry32` and `deriveRng` vectors.
  - Replace the procedural hash with the new value.
  - Keep the comment "If this fails, the layout algorithm changed — bump GENERATOR_VERSION and update the golden values."
- [ ] **Step 5: Run** `npm test`. Expected: all pass. Fix any tests that pinned v1 room positions by re-deriving them and saying so in the commit message. Also run `npx vitest run tests/generator/perf.test.ts` and make sure it is still under budget.
- [ ] **Step 6: Commit:** `feat(generator): halls keep off walls and never cross; generator v2`.

### Task 4: Direct tree layouts (`down`, `right`)

**Files:**

- Create: `src/generator/direct.ts`
- Modify: `src/generator/generate.ts`
- Test: `tests/generator/direct.test.ts`, `tests/generator/perf.test.ts`

**Interfaces:**

- Consumes: the capped groups type used by `placeRooms` (same input), `comparePaths`, `checkCorridors`.
- Produces: `placeDirect(groups, layout: "down" | "right"): { rooms, corridors, bounds }`. `generate` calls it when `opts.layout !== "procedural"` and sets `stats.corridorCrossings = 0`.
- The algorithm is spec §4. Base size is `clamp(5, 15, 4 + round(sqrt(fileCount)))`. Split the base-size line out of `roomSize` in place.ts into an exported `baseSide(fileCount)` and use it from both files, rather than duplicating it.
- Doors: the parent has one child-door at the middle of its bottom wall for `down` (`x = r.x + ((r.w - 1) >> 1)`). Every child-corridor lists it in `Room.doors` once per child, with `to` set to that child, so existing door consumers keep working. Each child's door is at the middle of its top wall.
- Corridor tiles for one child go: parent out-tile, down to the bus row (`parentBottom + 2`), across to the child door's x, down to the child out-tile. They are 4-connected and duplicate-free within one corridor.
- `right`: run the `down` algorithm with every group's w and h swapped, then transpose every rect `{x:y, y:x, w:h, h:w}`, door and tile.

- [ ] **Step 1: Write failing tests** in `tests/generator/direct.test.ts`:
  - Fixture `down`:
    - `/` is centred over its children (pin `/`'s rect and one leaf's rect after the first green run, and say so in a comment).
    - Children of `/` share a `y` and are ordered by `comparePaths` left to right.
    - `checkCorridors` is `[]`.
  - `right` equals `down` transposed: for every room id, `right.rect` equals `{x: down.rect.y, y: down.rect.x, w: down.rect.h, h: down.rect.w}`, and the same holds for corridor tiles.
  - The same tree with two different seeds gives deep-equal output.
  - Single folder: 1 room and 0 corridors.
  - 40-child fan-out: one row, invariants clean.
  - Capped: `generate(tree, "s", {maxRooms: 5, labyrinthNames: [], layout: "down"})` gives ≤ 5 rooms, and invariants are clean.
  - Sweep: the same 200 synthetic trees as Task 3, in both `down` and `right`. `checkCorridors` must be `[]` with zero tolerance.
- [ ] **Step 2: Run** `npx vitest run tests/generator/direct.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `direct.ts`. Start the file with a header comment that has an ASCII sketch of the band and bus layout.
- [ ] **Step 4: Wire it into `generate.ts`.** Extend `perf.test.ts` so the 100k-file tree in `down` stays under the same 1.5 s limit. Add a golden hash for `down` in `golden.test.ts`.
- [ ] **Step 5: Run** `npm test`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat(generator): direct tree layouts`.

### Task 5: Tidy interiors for direct layouts

**Files:**

- Modify: `src/generator/interior.ts`, `src/worker/handler.ts`
- Test: `tests/generator/interior.test.ts`

**Interfaces:**

- Consumes: `Layout` and `checkInterior`.
- Produces:
  - `generateRoomInterior(room, files, childRoomIds, seed, layout: Layout = "procedural")`.
  - `generateFileChamber(path, lines, outline, todos, seed, layout: Layout = "procedural")`.
  - The handler passes `dungeon.layout` at all four call sites (handler.ts ~430, 445, 454, 463).
- Direct room interior (spec §6):
  - Chamber files are chosen exactly as today (largest 48 get chambers, the rest go on the shelf), but the chambers are then ordered by `comparePaths`.
  - Alternate the rows: top for even index, bottom for odd.
  - No rng.
  - The hall, exits, vestibule and shelf are built exactly as procedural, so the same rendering and walking code works.
- Direct file chamber:
  - Chests go in source order along the middle row, wrapping 2 rows down when full.
  - Traps go in rows below the chests.
  - No rng positions.
  - The floor size is as today. If an item cannot fit, fall back to the next free floor cell in reading order. The item is never dropped.

- [ ] **Step 1: Write failing tests:**
  - For every fixture room and each layout, `checkInterior(generateRoomInterior(…))` is `[]`.
  - Direct chamber paths are in `comparePaths` order with alternating rows.
  - A direct file chamber for `src/util/strings.ts` has chest x positions increasing with source line within a row, and its chest count equals its outline count.
  - Procedural output is unchanged (deep-equal to calling it without the `layout` argument).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** both functions and the handler wiring.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(interior): tidy interiors in direct layouts`.

### Task 6: Toggle UI, key, link and snapshot wiring

**Files:**

- Create: `src/ui/layoutControl.ts`
- Modify: `src/ui/app.ts`, `src/ui/explorer.ts` (`keyCommand`), `src/ui/helpLogic.ts`, `src/main.ts`, `src/ui/snapshot.ts`
- Tests: `tests/ui/layoutControl.test.ts`, `tests/ui/*` (keyCommand, help), `tests/ui/snapshot*.test.ts`, `e2e/layout.spec.ts`

**Interfaces:**

- Consumes: `Layout`, `LinkState.layout`, `GenOptions.layout`.
- Produces:
  - `nextLayout(l: Layout): Layout` cycles procedural → down → right → procedural.
  - `layoutLabel(l)` returns `"Procedural" | "Direct ↓" | "Direct →"`.
  - `layoutAnnouncement(l)` returns `"Layout: procedural" | "Layout: direct, top-down" | "Layout: direct, left-to-right"`.
  - `mountLayoutControl(toolbar, initial, { onChange(l) })` returns `{ set(l), destroy() }`.
  - `keyCommand("v")` returns `{ type: "toggle", what: "layout" }`.
  - The help row is `{ keys: ["v"], does: "Switch layout: procedural / direct ↓ / direct →" }`.
  - `SnapshotOptions.layout?: "down" | "right"`.
- Control: a `role="radiogroup"` with `aria-label="Layout"` holding three `role="radio"` buttons with `aria-checked`. Arrow keys move between them; Enter or Space selects. It uses the existing toolbar button classes so focus rings and contrast are inherited.
- Wiring:
  - `Settings` gains `layout?`, and `genOptions` passes it through (default procedural).
  - `main.ts` gets a `relayout(l)` that mirrors `reseed`:
    1. Regenerate with the same seed.
    2. Update `loaded.settings`.
    3. Write the link (skipped in snapshot mode).
    4. Call `show(dungeon, loaded, { focusRoom })`, which keeps the room the player was in or above as the selected or centred room on the overview.
  - The announcement goes through the existing aria-live announcer.
  - The snapshot writer copies `layout` when it is not procedural. The snapshot loader reads it into settings.
- Notices: the existing notices container survives re-render. Do not re-show the old-generator notice on a relayout.

- [ ] **Step 1: Write failing unit tests:**
  - `nextLayout` cycles through all three.
  - The labels and announcements are exact strings.
  - `keyCommand("v")` returns the toggle-layout command.
  - The help list includes `v`.
  - Snapshot round trip keeps `layout: "down"` and omits procedural.
  - Vitest runs in the `node` environment with no DOM, so `mountLayoutControl` is tested in e2e (Step 4, check 6).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** the code and the wiring.
- [ ] **Step 4: Write `e2e/layout.spec.ts`**, using the fixture setup from `e2e/fixture.ts`:
  1. Load the fixture. Click "Direct ↓" and expect the URL hash to contain `layout=down` and the live region to say "Layout: direct, top-down".
  2. Press `v` and expect `layout=right`. Press `v` again and expect no `layout` in the hash.
  3. Set `layout=down` and reload. The radio "Direct ↓" is checked.
  4. Walk into a room. Switch the layout. Expect no console errors and the overview to be shown with that room in the Places list selected.
  5. Export a snapshot in `down`, open it, and expect "Direct ↓" to be checked.
  6. Radiogroup a11y: exactly one radio has `aria-checked="true"`. With the focus on a radio, ArrowRight moves the focus to the next radio.
- [ ] **Step 5: Run** `npm test && npm run e2e`. Expected: PASS.
- [ ] **Step 6: Commit:** `feat(ui): layout toggle (v), link and snapshot support`.

### Task 7: README

**Files:**

- Modify: `README.md`

- [ ] **Step 1:** Make these edits:
  - Add a "Layouts" subsection under the how-it-works section: what each layout is, that direct ignores the seed, and that halls never touch walls or cross.
  - Add `v` to the keys table.
  - Add `layout=down|right` to the link format section.
  - Add a line under the generator-version note: "v2 (layout modes) changed procedural corridors; v1 links open with a notice."
  - Re-record nothing: the GIF stays as is.
- [ ] **Step 2: Verify:** `npx prettier --check README.md` passes or is not configured for md. Read the changed sections back.
- [ ] **Step 3: Final verification:** `npm run lint && npm run typecheck && npm test && npm run build && npm run e2e`. State the real totals.
- [ ] **Step 4: Commit:** `docs: layout modes`.
