# LCE: layout modes and clean corridors (spec)

Status: approved design, 2026-11-12. Extends `docs/spec.md`. Where the two disagree, this file wins for
the topics it covers.

## 1. Goal

The user can switch the folder map between three layouts:

| Layout                | Link value             | What it looks like                                                       |
| --------------------- | ---------------------- | ------------------------------------------------------------------------ |
| Procedural (default)  | none (`layout` absent) | today's seeded, organic placement                                        |
| Direct, top-down      | `layout=down`          | a tidy tree: root at the top, each folder's subfolders in a row below it |
| Direct, left-to-right | `layout=right`         | the same tree turned sideways: root on the left, depth grows right       |

In **every** layout, corridors are clean:

- **Wall gap:** no corridor tile is 4-neighbour adjacent to a room tile (room rects include their wall
  ring), except the one tile directly outside a door the corridor starts or ends at.
- **No crossings or merges:** no tile belongs to two corridors.

The procedural layout keeps its look and stays seeded; only its corridor rules and the minimum gap
between rooms change.

## 2. Non-goals

- No new data sources, signals or scan behaviour.
- No user-draggable rooms or manual layout editing.
- Fog, search, panels, snapshot and minimap behave as today. They consume `Dungeon` and do not care
  how it was laid out.

## 3. Data and API

- `type Layout = "procedural" | "down" | "right"` in `src/core/types.ts`.
- `GenOptions` gains `layout: Layout`. `DEFAULT_OPTIONS.layout = "procedural"`.
- `generate(tree, seed, opts)` dispatches after grouping and capping: `procedural` calls
  `placeRooms(groups, seed)` (place.ts); `down` and `right` call `placeDirect(groups, layout)`
  (new `src/generator/direct.ts`). Both return the same `{ rooms, corridors, bounds }` shape.
- `Dungeon` gains `layout: Layout` (written after `seed` so JSON stays byte-stable) and
  `stats: { corridorCrossings: number }` (written last; always 0 for direct layouts).
- `GENERATOR_VERSION` becomes **2**, because procedural corridors change. Old links and snapshots show
  the existing "made with an older generator" notice.
- Interiors: `generateRoomInterior(room, files, seed, layout)` and
  `generateFileChamber(…, layout)` take the layout (section 6).

## 4. Direct layout (`placeDirect`)

Deterministic and seed-free: the same tree always gives the same map.

- **Room size:** `clamp(5, 15, 4 + round(sqrt(fileCount)))` square, the procedural base size **without**
  jitter. Labyrinths and the entrance use the same rule.
- **Order:** children of a room are sorted by `comparePaths` on their id.
- **Tidy tree (described for `down`):**
  - Each subtree gets a band of columns. Band width = `max(own room width, sum of child band widths +
SIB_GAP × (children − 1))`, with `SIB_GAP = 3`.
  - A parent is centred over the span of its children's room centres, clamped to its band. A leaf
    sits at the left edge of its band, which is the same as its room.
  - Depth rows: all rooms at depth d share a row. The row's top is the previous row's top + the
    tallest room in the previous row + `LEVEL_GAP`, with `LEVEL_GAP = 5`. Rooms in a row are
    top-aligned.
- **Corridors (`down`), per parent with children:**
  - The parent's single child-door is in the middle of its bottom wall (not a corner).
  - Each child's door is in the middle of its top wall.
  - The hall goes straight down from the parent's door to a **bus row** 2 tiles below the parent's
    bottom wall. It runs along the bus row to above each child's door, then straight down into it.
  - One parent's halls share the bus row and the trunk, so they are stored as one corridor per child
    whose tiles overlap. **Rule refinement:** corridors that share the same parent `from` may share
    tiles. Corridors with different parents may not. The checker in section 7 enforces exactly this.
  - Only one child: the hall is a single elbow (down, across, down).
- **`right`:** compute the `down` layout on swapped axes (width ↔ height), then transpose every rect,
  door and tile (`x ↔ y`). Doors become the right wall (parent) and the left wall (child).
- **Guarantees, by construction:** bands are disjoint, so subtrees never overlap and halls of
  different parents never cross. The bus row is 2 tiles below the parent and at least 3 tiles above
  the next row (`LEVEL_GAP = 5`), so halls keep 1 tile off every wall except at their doors.
- **Bounds and normalisation:** same as `placeRooms`: shift so the min x and y are 0.
- **Performance:** O(rooms + corridor tiles). With the 400-room cap it is trivially fast. It must
  stay inside the existing 1.5 s budget for the 100k-file perf test.

## 5. Clean procedural corridors (`place.ts`)

- **Gap between rooms:** the seeded gap becomes `rng.int(3, 5)` (was 2–4). `RectIndex.isFree` margin
  becomes 2 tiles (was 1), so any two rooms have at least 2 empty tiles between them, diagonals
  included.
- **Router blocking**, applied in this order:
  1. All room tiles are blocked.
  2. The 1-tile **halo** around every room is blocked.
  3. Before each route, the router unblocks only that corridor's two door-out tiles.
  4. After each route, the path tiles **and their 4-neighbours** are blocked, so later halls neither
     cross nor run alongside it.
- **Tie-breaking** stays N, E, S, W, so routes remain deterministic.
- **Fallback (rare):** if no path exists with rule 4, the router retries that one corridor with
  rule 4 lifted. The halo rule always holds. Each fallback increments
  `Dungeon.stats.corridorCrossings`, and the count is 0 for the fixture repo.
- **Sibling sharing:** procedural halls each start from their own door, so the sharing refinement in
  section 4 is not needed here.
- `SEARCH_PAD` grows from its current value by 2, to account for the halo.

## 6. Interiors

**Procedural:** unchanged, except that walkable hall areas obey the same wall gap. Today the layout
already leaves one vestibule cell between a chamber door and the hall wall, so this is verified by
the checker rather than redesigned.

**Direct (`down` and `right`), inside a folder room:**

- One straight horizontal hall. File chambers sit above and below it, sorted by `comparePaths` (not
  by size) and packed left to right.
- Chambers are the same square sizes as procedural, with 1 empty tile between neighbours.
- Upper and lower rows alternate in path order: 1st up, 2nd down, and so on.
- Exits are the same as procedural: `up` on the left wall, child rooms on the right wall.
- No seeded side choice.
- The shelf is unchanged (the same 48-chamber cap).

**Direct, inside a file chamber:**

- Chests sit in a single row along the middle line, in source order (by start line), wrapping onto
  the next free row 2 tiles down when the floor is full.
- Traps go in their own row(s) below the chests, also in source order.
- The lectern is in the same spot as procedural.

## 7. Invariant checker (test helper, `tests/generator/invariants.ts`)

`checkCorridors(dungeon): string[]` returns violations; an empty list means clean.

- **Halo rule:** for each corridor tile t, if t is 4-adjacent to any room tile, then t must be the
  out-tile of a door of that room, and that door's `to` must be the other end of the corridor.
- **Overlap rule:** a tile appears in two corridors only if those corridors have the same `from`.
- **Inside rule:** no corridor tile lies inside any room rect.
- **Shape rule:** every corridor is 4-connected, starts at its parent door's out-tile and ends at its
  child door's out-tile.

`checkInterior(interior): string[]` applies the same halo and inside rules to interiors.

## 8. UI

- **Toolbar control:** a three-way segmented control "Procedural / Direct ↓ / Direct →" next to the
  fog toggle. Keyboard: `v` (view) cycles the three in that order; `l` is already the legend key. The help overlay lists `v`.
- **What a change does:**
  1. Writes the link via `replaceState`.
  2. Regenerates in the worker with the same tree, seed and options.
  3. Keeps the current room selected and centred if it still exists.
  4. Keeps fog and explored state; explored rooms are keyed by room id, which does not depend on
     layout.
  5. The live region announces "Layout: direct, top-down".
- **Link:**
  - `encodeLink` appends `layout=down|right` after `gv`, only when not procedural.
  - `decodeLink` accepts an absent `layout`, `down` or `right`. Any other value is an error: "The
    link's layout must be down or right."
  - Key order becomes src, seed, fog, gv, layout, rooms, lab.
- **Snapshot:** a snapshot stores the tree and regenerates on open, so `SnapshotOptions` gains an
  optional `layout`. It is written only when the layout is not procedural, and the snapshot opens in
  that layout. The toggle works inside a snapshot exactly as in the app; there is just no link to
  update.
- **Accessibility:** the segmented control has `role="radiogroup"` with radio buttons and visible
  focus rings, and meets the existing contrast test.

## 9. Tests

- Unit tests:
  - `placeDirect` on the fixture: room order, centring, row alignment, and a pinned rect for `/`
    and one leaf.
  - `right` equals `down` transposed.
- **Invariant sweep:** `checkCorridors` returns `[]` for the fixture in all 3 layouts, and for 200
  seeded random trees (1–400 rooms, depth ≤ 12, fan-out ≤ 30) in both direct layouts. Procedural is
  checked on the same trees with the halo rule always on. Crossings are allowed only when
  `stats.corridorCrossings > 0`, and the total across the sweep must be ≤ 1% of corridors.
- **Interiors:** `checkInterior` is clean for every fixture room and file in all layouts. Direct
  ordering tests cover chambers by path and chests by line.
- **Golden:** new pinned values for `GENERATOR_VERSION = 2`, one hash per layout.
- **Link:** round-trip for `layout`, error for a bad value, and procedural omits the key.
- **Perf:** the existing 100k-file test is extended to direct layouts, under 1.5 s.
- **E2E:**
  1. Toggle via the button and via `v`.
  2. The URL gains and loses `layout`.
  3. Reloading the URL restores the layout.
  4. The selected room survives the switch.
  5. A snapshot exported in `down` reopens in `down`.

## 10. Docs

README: a "Layouts" subsection under how it works, `v` in the keys table, `layout` in the link
format, and a note that version 2 changed procedural corridors.
