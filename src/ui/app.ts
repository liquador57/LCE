// The explorer controller: the walkable dungeon on screen. main.ts loads a repo and hands the
// generated dungeon to showExplorer(), which owns the canvas, the panels (panels.ts), input
// and the three levels from then on.

import type { Dungeon, FileNode, Layout, Room } from "../core/types";
import { ENTRANCE_ROOM_ID, basename, dirname } from "../core/paths";
import { ownGet } from "../core/records";
import type { FileChamber, RoomInterior } from "../generator/interior";
import { drawMinimap, minimapLayout, minimapTileAt } from "../render/minimap";
import { Renderer } from "../render/renderer";
import { Renderer3D } from "../render/renderer3d";
import type { FeaturesData } from "../worker/protocol";
import type { WorkerClient } from "../worker/client";
import {
  announceEnter,
  buildChamberItems,
  buildInteriorItems,
  buildOverviewItems,
  type A11yHandlers,
  type A11yItem,
} from "./a11y";
import {
  enterLevel,
  initialState,
  keyCommand,
  step,
  type Action,
  type Effect,
  type ExplorerState,
  type Level,
  type StepResult,
} from "./explorer";
import { Explored, filterByExplored, mountFogControls, revealMask } from "./fog";
import { LoadGate } from "./loadGate";
import { mountLayoutControl, nextLayout } from "./layoutControl";
import { load3dPref, mount3dToggle, save3dPref, webglAvailable } from "./view3dControl";
import { NOTICE_HOST_CLASS, mountLinkTools, type LinkTools } from "./share";
import { MINIMAP_SIZE, mountPanels } from "./panels";
import {
  breadcrumbSegments,
  fileSignalRows,
  LEGEND_ENTRIES,
  roomSignalRows,
  type DetailsTarget,
} from "./panelsLogic";
import {
  buildChamberView,
  buildInteriorView,
  buildOverviewView,
  overviewBadges,
  type SceneView,
} from "./scenes";
import { openHelp, type HelpOverlay } from "./helpOverlay";
import { openSearch, type SearchIndex, type SearchOverlay } from "./searchOverlay";
import { currentTheme, onThemeChange } from "./theme";

/** Shown in the code view for a file whose text a snapshot does not carry. */
export const NOT_INCLUDED_MESSAGE = "File contents were not included in this snapshot.";

/** Holding a movement key walks this many tiles per second. */
const STEPS_PER_SECOND = 12;
/** A key must be held this long before it starts repeating, so a quick tap is exactly one step. */
const REPEAT_DELAY_MS = 220;
/** A pointer that moved less than this many pixels between press and release was a click, not a drag. */
const CLICK_SLOP_PX = 5;

/** True when the keyboard focus is in a text field (typing there must not move the player). */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === "INPUT" ||
    target.tagName === "TEXTAREA" ||
    target.tagName === "SELECT" ||
    target.isContentEditable
  );
}

/** "New repo": clear the link from the address bar first, or the reload would open the same repo again. */
function startOver(): void {
  history.replaceState(null, "", location.pathname + location.search);
  location.reload();
}

/** Fog of war settings from main.ts: where progress is saved, whether fog starts on, and who to tell when it is toggled (so the link follows). */
export type FogOptions = { key: string; enabled: boolean; onToggle(on: boolean): void };

/** What main.ts gets once the explorer's panels exist: places to put the scan controls, and the live signals feed. */
/** The layout switch (spec-layouts.md section 8); main.ts regenerates and remounts on a change. */
export type LayoutOptions = {
  layout: Layout;
  /** The user picked `next`; `focusRoom` is the room they were in (or standing on), if any. */
  onChange(next: Layout, focusRoom: string | undefined): void;
  /** Start on the overview centred on this room instead of the entrance (after a switch). */
  focusRoom?: string;
  /** Put the keyboard focus back on the switch (it had it before the switch rebuilt the explorer). */
  focusSwitch?: boolean;
  /** Said once the explorer is up, e.g. "Layout: direct, top-down". */
  announce?: string;
};

export type ExplorerApi = {
  /** The top bar's button group. */
  toolbar: HTMLElement;
  /** The overlay element the panels live in. */
  layer: HTMLElement;
  /** Status line + screen-reader announcement. */
  say(text: string): void;
  /** Replaces the signals (after a scan found more): glyphs and details update, the layout never does. */
  setSignals(signals: FeaturesData): void;
};

/** What the panels need to know about the level a SceneView shows (the view itself holds only drawing data). */
type ViewData =
  | { kind: "overview" }
  | { kind: "room"; interior: RoomInterior }
  | { kind: "file"; chamber: FileChamber; text: string; binary: boolean; unavailable: boolean };

/**
 * The walkable dungeon: one full-viewport canvas plus the panels around it (panels.ts).
 * Drag pans, wheel (or +/-) zooms, WASD / arrows walk, "/" searches, clicks jump.
 * Returns a disposer that removes every listener it added, stops the loop and frees the renderer.
 *
 * How it fits together: `state` (explorer.ts) is the pure game state. Each level also has a
 * SceneView (grid, lookups, glyphs, labels) built from worker data; `views` keeps one per level
 * on the way down, so `views.length === state.stack.length + 1` and the last one is on screen.
 */
export function showExplorer(
  root: HTMLElement,
  client: WorkerClient,
  dungeon: Dungeon,
  repoName: string,
  initialSignals: FeaturesData = { features: {}, notes: [] },
  /** Seed controls and the Share button; omitted when only the map is needed. */
  link?: Omit<LinkTools, "say">,
  /** Fog of war; omitted = progress is tracked in memory only and fog starts off. */
  fogOpts?: FogOptions,
  /** Called once the panels exist (main.ts mounts the scan controls and feeds new signals through it). */
  onMounted?: (api: ExplorerApi) => void,
  /** The layout switch; omitted = no switch. */
  layoutOpts?: LayoutOptions,
): () => void {
  let signals = initialSignals; // replaced as a content scan finds more
  const canvas = document.createElement("canvas");
  canvas.className = "map-canvas";
  // The canvas must be in the page before the renderer measures it. Notices (share.ts) survive a re-render.
  root.replaceChildren(canvas, ...root.querySelectorAll(`:scope > .${NOTICE_HOST_CLASS}`));

  const renderer = new Renderer(canvas);
  renderer.setTheme(currentTheme()); // high contrast may already be on (saved choice or system setting)

  // ---- 3D view (spec-3d.md): a second renderer on its own canvas, made the first time 3D is turned on.
  // Every scene, fog, theme and player change goes to both renderers; only the visible one draws frames.
  let r3d: Renderer3D | null = null;
  let canvas3d: HTMLCanvasElement | null = null;
  let labelLayer: HTMLElement | null = null;
  let on3d = false;
  const can3d = webglAvailable();
  /** Runs `fn` on the 2D renderer and, once it exists, the 3D one. */
  const draw = (fn: (r: Renderer | Renderer3D) => void): void => {
    fn(renderer);
    if (r3d) fn(r3d);
  };
  /** How many tiles tall the 2D view shows: the 3D camera starts at the height that shows the same. */
  const tilesTall = (): number => renderer.camera.viewH / renderer.camera.scale;
  const stopThemeWatch = onThemeChange(() => draw((r) => r.setTheme(currentTheme())));
  const overview = buildOverviewView(dungeon, repoName, signals.features);
  // After a layout switch, start where the user was: the centre of that room on the new map.
  const focusRect = dungeon.rooms.find((r) => r.id === layoutOpts?.focusRoom)?.rect;
  const spawn = focusRect
    ? { x: focusRect.x + Math.floor(focusRect.w / 2), y: focusRect.y + Math.floor(focusRect.h / 2) }
    : overview.spawn;
  let state: ExplorerState = initialState(overview.grid, spawn);
  const views: SceneView[] = [overview];
  const viewData = new WeakMap<SceneView, ViewData>([[overview, { kind: "overview" }]]);
  const zoomOf = new WeakMap<SceneView, number>(); // the zoom each level had when we left it
  const current = (): SceneView => views[views.length - 1] as SceneView;
  const currentData = (): ViewData => viewData.get(current()) ?? { kind: "overview" };
  const roomById = new Map<string, Room>(dungeon.rooms.map((r) => [r.id, r]));
  const fileIndex = new Map<string, FileNode>(); // every file seen in a loaded room, for the details panel

  const panels = mountPanels(root, {
    onBack: startOver,
    onJump: (depth) => jumpToDepth(depth),
    onHelp: () => openHelpOverlay(),
  });
  panels.setLegend(LEGEND_ENTRIES);
  const say = (text: string): void => panels.say(text);
  if (link) mountLinkTools(panels.toolbar, { ...link, say });
  // (setSignals is a function declaration further down, so it can be handed out here.)
  onMounted?.({
    toolbar: panels.toolbar,
    layer: panels.layer,
    say,
    setSignals: (next) => setSignals(next),
  });

  // ---- fog of war: which overview rooms are explored, and what the fog hides ------------------
  // Progress is tracked even while fog is off, so switching it on shows what you have already seen.
  const explored = new Explored(fogOpts?.key ?? "", fogOpts ? undefined : null);
  let fogOn = fogOpts?.enabled ?? false;
  const entranceRoom = dungeon.rooms.find((r) => r.kind === "entrance");
  if (entranceRoom) explored.add(entranceRoom.id); // you start in the entrance
  const fogControls = fogOpts
    ? mountFogControls(panels.toolbar, fogOn, {
        onToggle: () => setFog(!fogOn),
        onReset: () => resetExploration(),
      })
    : null;
  // ---- layout switch ---------------------------------------------------------------------------
  /** The room the user is in (deepest room level on the stack), or standing on in the overview. */
  const currentRoomId = (): string | undefined => {
    for (let i = views.length - 1; i >= 0; i--) {
      const d = viewData.get(views[i] as SceneView);
      if (d?.kind === "room") return d.interior.roomId;
    }
    return overview.lookup.roomAt(state.player.x, state.player.y)?.roomId;
  };
  const switchLayout = (next: Layout): void => layoutOpts?.onChange(next, currentRoomId());
  // Bottom-right, beside the status line (the top bar has no room left at common widths): 3D, then layout.
  const switches = document.createElement("div");
  switches.className = "view-switches";
  panels.layer.append(switches);
  const toggle3d = mount3dToggle(switches, false, {
    available: can3d,
    onChange: (on) => set3d(on, true),
  });
  if (layoutOpts) {
    mountLayoutControl(switches, layoutOpts.layout, { onChange: switchLayout });
    if (layoutOpts.focusSwitch)
      panels.layer.querySelector<HTMLElement>('.layout-option[aria-checked="true"]')?.focus();
  }

  let fogMask: Uint8Array | null = null; // non-null only while fog is on and the overview is on screen
  let fogStamp: string | null = null; // what the mask was built from; null forces a rebuild

  // ---- what the panels show for the level on screen -----------------------------------------
  const roomTarget = (room: Room): DetailsTarget => {
    const folder = room.folders[0] ?? room.id;
    return room.kind === "labyrinth"
      ? { kind: "labyrinth", path: folder, fileCount: room.fileCount, bytes: room.bytes }
      : {
          kind: "folder",
          path: folder,
          folders: room.folders,
          fileCount: room.fileCount,
          bytes: room.bytes,
        };
  };
  /** Signal rows under the details: counts for a room (notes on the entrance), explanations for a file. */
  const roomRows = (room: Room): [string, string][] =>
    room.kind === "labyrinth" // its note already explains it
      ? []
      : roomSignalRows(
          signals.features,
          room.folders,
          room.kind === "entrance" ? signals.notes : [],
        );
  const fileRows = (path: string): [string, string][] => {
    const node = fileIndex.get(path);
    return node ? fileSignalRows(ownGet(signals.features, path) ?? [], node) : [];
  };
  const fileTarget = (path: string): DetailsTarget | null => {
    const node = fileIndex.get(path);
    return node ? { kind: "file", path, size: node.size, ext: node.ext } : null;
  };

  /** The sentence announced when a level is entered (or returned to). */
  const arrival = (): string => {
    const data = currentData();
    if (data.kind === "overview")
      return announceEnter({ kind: "overview", name: repoName, rooms: dungeon.rooms.length });
    if (data.kind === "room") {
      const id = data.interior.roomId;
      return announceEnter({
        kind: "room",
        name: id === ENTRANCE_ROOM_ID ? repoName : id,
        files: data.interior.chambers.length + data.interior.shelf.length,
        exits: data.interior.exits.length,
      });
    }
    return announceEnter({
      kind: "file",
      name: basename(data.chamber.path),
      chests: data.chamber.chests.length,
      traps: data.chamber.traps.length,
    });
  };

  const a11yHandlers: A11yHandlers = {
    goRoom: (roomId) => runGated(() => enterRoom(roomId)),
    explore: (roomId) => exploreRoom(roomId),
    openFile: (path) => runGated(() => enterFile(path)),
    openCode,
    select: (path) => select(path),
    up: () => dispatch({ type: "up" }),
    search: () => void openSearchOverlay(),
  };

  /** The overview's place list; with fog on it holds only explored rooms and the passages next to them. */
  const overviewItems = (): A11yItem[] =>
    buildOverviewItems(dungeon, repoName, a11yHandlers, fogOn ? explored : null);

  // What the details panel shows is remembered as a function so a scan can redraw it with fresh signal rows.
  let detailsOf: (() => [DetailsTarget, [string, string][]] | null) | null = null;
  const showDetailsOf = (fn: () => [DetailsTarget, [string, string][]] | null): void => {
    detailsOf = fn;
    refreshDetails();
  };
  const refreshDetails = (): void => {
    const d = detailsOf?.();
    if (d) panels.showDetails(d[0], d[1]);
  };

  /** Rebuilds breadcrumb, places list, details and code view for the level on screen. */
  const refreshPanels = (): void => {
    const levels = [...state.stack.map((s) => s.level), state.level];
    panels.setBreadcrumb(breadcrumbSegments(repoName, levels));
    const data = currentData();
    let items: A11yItem[];
    if (data.kind === "overview") {
      items = overviewItems();
      // The room the player stands in (after a layout switch: the room they were in), else the entrance.
      const hereId = overview.lookup.roomAt(state.player.x, state.player.y)?.roomId;
      const here =
        (hereId === undefined ? undefined : roomById.get(hereId)) ??
        dungeon.rooms.find((r) => r.kind === "entrance");
      showDetailsOf(() => (here ? [roomTarget(here), roomRows(here)] : null));
      panels.clearCode();
    } else if (data.kind === "room") {
      items = buildInteriorItems(data.interior, a11yHandlers);
      const room = roomById.get(data.interior.roomId);
      showDetailsOf(() => (room ? [roomTarget(room), roomRows(room)] : null));
      panels.clearCode();
    } else {
      items = buildChamberItems(data.chamber, a11yHandlers);
      const path = data.chamber.path;
      showDetailsOf(() => {
        const target = fileTarget(path);
        return target ? [target, fileRows(path)] : null;
      });
      if (data.binary) panels.showCodeMessage(data.chamber.path, "Binary file — no preview.");
      else if (data.unavailable) panels.showCodeMessage(data.chamber.path, NOT_INCLUDED_MESSAGE);
      else panels.showCode(data.chamber.path, data.text);
    }
    panels.setA11yList(items);
  };

  /** Puts the current level on screen. */
  const present = (): void => {
    const v = current();
    draw((r) => r.setScene(v.grid, v.entities, v.labels));
    fogStamp = null; // a new scene: the fog and the room overlays must be applied to it again
    syncFog();
    renderer.camera.zoom = zoomOf.get(v) ?? 1;
    draw((r) => r.setPlayer(state.player.x, state.player.y));
    renderer.camera.centerOn(state.player.x + 0.5, state.player.y + 0.5);
    renderer.invalidate();
    r3d?.resetCamera(tilesTall()); // each level starts straight overhead, like the 2D view
    refreshPanels();
  };
  present();
  // After a layout switch, say which layout this is instead of the welcome line.
  say(
    layoutOpts?.announce ??
      `${repoName}: walk with WASD or the arrow keys, Enter to go in, / to search, ? for help.`,
  );
  if (can3d && load3dPref()) set3d(true, false); // the saved choice; the welcome line stays

  /** Moves the camera to the player (snapping, so it is fine for prefers-reduced-motion too). */
  const follow = (): void => {
    draw((r) => r.setPlayer(state.player.x, state.player.y)); // in 3D the camera's focus follows
    renderer.camera.centerOn(state.player.x + 0.5, state.player.y + 0.5);
    renderer.invalidate();
  };

  // ---- applying results -------------------------------------------------------------------
  /** Adopts a new state from `step` (which can move the player or go UP a level). */
  const adopt = (next: ExplorerState, recenter: boolean): void => {
    const before = current();
    const moved = next.player !== state.player;
    state = next;
    views.length = Math.min(views.length, state.stack.length + 1); // going up drops the levels we left
    if (current() !== before) {
      zoomOf.set(before, renderer.camera.zoom);
      stopHolding(); // do not keep walking into the level we just arrived in
      present();
      say(arrival()); // only going UP gets here; going down says its own thing
    } else if (moved) {
      draw((r) => r.setPlayer(state.player.x, state.player.y));
      if (recenter) follow();
      else renderer.invalidate();
    }
    if (current() === overview) exploreHere();
    syncFog();
  };

  /** Goes DOWN one level with data the worker just produced. */
  const descend = (level: Level, view: SceneView, data: ViewData): void => {
    zoomOf.set(current(), renderer.camera.zoom);
    stopHolding();
    state = enterLevel(state, level, view.grid, view.spawn);
    views.push(view);
    viewData.set(view, data);
    if (level.kind !== "overview") markExplored(level.roomId); // being inside a room (or one of its files) explores it
    present();
  };

  // ---- fog helpers ----------------------------------------------------------------------------
  const updatePercent = (): void =>
    fogControls?.setPercent(explored.percent(dungeon.rooms.length, (id) => roomById.has(id)));
  updatePercent();

  /** Rebuilds the fog mask and the visible entities / labels when the explored set or the player cell changed. */
  function syncFog(): void {
    const onOverview = current() === overview;
    const wantFog = fogOn && onOverview;
    const stamp = wantFog ? `${explored.revision}|${state.player.x},${state.player.y}` : "";
    if (stamp === fogStamp) return;
    fogStamp = stamp;
    if (!wantFog) {
      fogMask = null;
      draw((r) => r.setFog(null));
      if (onOverview) draw((r) => r.setOverlays(overview.entities, overview.labels));
      return;
    }
    const mask = revealMask(overview.grid, explored, state.player, undefined, dungeon);
    fogMask = mask;
    draw((r) => r.setFog(mask));
    // Glyphs and names of rooms you have not been to would give them away.
    const entities = filterByExplored(overview.entities, overview.grid, dungeon.rooms, explored);
    const labels = filterByExplored(overview.labels, overview.grid, dungeon.rooms, explored);
    draw((r) => r.setOverlays(entities, labels));
  }

  /** Marks an overview room explored (ids from another layout are ignored) and refreshes what shows it. */
  function markExplored(roomId: string): void {
    if (!roomById.has(roomId) || !explored.add(roomId)) return;
    updatePercent();
    syncFog();
    if (fogOn && current() === overview) panels.setA11yList(overviewItems()); // new passages may have opened
  }

  /** Walking (or being sent) onto the overview: the room under the player is now explored. */
  function exploreHere(): void {
    const here = overview.lookup.roomAt(state.player.x, state.player.y);
    if (here) markExplored(here.roomId);
  }

  /** An "Unexplored passage" button: explore the room and put the player in its middle. */
  function exploreRoom(roomId: string): void {
    const room = roomById.get(roomId);
    if (!room || current() !== overview) return;
    markExplored(roomId);
    dispatch({
      type: "click",
      x: room.rect.x + Math.floor(room.rect.w / 2),
      y: room.rect.y + Math.floor(room.rect.h / 2),
    });
  }

  function setFog(on: boolean): void {
    fogOn = on;
    fogControls?.setEnabled(on);
    fogOpts?.onToggle(on); // updates the link's fog= value
    fogStamp = null;
    syncFog();
    if (current() === overview) panels.setA11yList(overviewItems());
    say(on ? "Fog of war on" : "Fog of war off");
  }

  function resetExploration(): void {
    explored.reset();
    if (entranceRoom) explored.add(entranceRoom.id);
    updatePercent();
    fogStamp = null;
    syncFog();
    if (current() === overview) panels.setA11yList(overviewItems());
    say("Exploration reset");
  }

  // Only one level load runs at a time; input is ignored while it does (see loadGate.ts).
  const gate = new LoadGate();
  const noteFiles = (files: readonly FileNode[]): void => {
    for (const f of files) fileIndex.set(f.path, f);
  };

  async function enterRoom(roomId: string): Promise<void> {
    const data = await client.roomInterior(roomId);
    noteFiles(data.files);
    descend({ kind: "room", roomId }, buildInteriorView(data.interior, signals.features), {
      kind: "room",
      interior: data.interior,
    });
    say(arrival());
  }

  async function enterFile(path: string): Promise<void> {
    const roomId = state.level.kind === "overview" ? "" : state.level.roomId;
    const data = await client.fileChamber(path);
    descend(
      { kind: "file", roomId, path },
      buildChamberView(data.chamber, ownGet(signals.features, path) ?? []),
      {
        kind: "file",
        chamber: data.chamber,
        text: data.text,
        binary: data.binary === true,
        unavailable: data.unavailable === true,
      },
    );
    say(
      data.binary
        ? `${path} is a binary file: nothing to read.`
        : data.unavailable
          ? NOT_INCLUDED_MESSAGE
          : arrival(),
    );
  }

  /** Runs a level load through the gate; failures go to the status line. */
  function runGated(fn: () => Promise<void>): void {
    gate
      .run(fn)
      .catch((err: unknown) =>
        say(`Could not open it: ${err instanceof Error ? err.message : String(err)}`),
      );
  }

  /** Shows the details of the folder / file under the player (what "select" means). */
  function select(path: string): void {
    say(`Selected ${path || repoName}`);
    if (state.level.kind === "overview") {
      const room = dungeon.rooms.find((r) => r.folders.includes(path));
      if (room) showDetailsOf(() => [roomTarget(room), roomRows(room)]);
    } else {
      showDetailsOf(() => {
        const target = fileTarget(path);
        return target ? [target, fileRows(path)] : null;
      });
    }
  }

  /**
   * New signals from a running scan. Only the glyph layers and the details rows are rebuilt: the grids,
   * lookups and labels of every level stay as they are, so nothing can move.
   */
  function setSignals(next: FeaturesData): void {
    signals = next;
    for (const view of views) {
      const data = viewData.get(view);
      if (!data) continue;
      if (view === overview) {
        // Keep the labyrinth glyphs, replace the room badges.
        view.entities = [
          ...view.entities.filter((e) => e.kind === "labyrinth"),
          ...overviewBadges(dungeon, signals.features),
        ];
      } else if (data.kind === "room") {
        view.entities = buildInteriorView(data.interior, signals.features).entities;
      } else if (data.kind === "file") {
        view.entities = buildChamberView(
          data.chamber,
          ownGet(signals.features, data.chamber.path) ?? [],
        ).entities;
      }
    }
    if (current() === overview) {
      fogStamp = null; // the fog filter works on the entity list: apply it to the new one
      syncFog();
    } else {
      const v = current();
      draw((r) => r.setOverlays(v.entities, v.labels));
    }
    refreshDetails();
  }

  /** Shows the file's code at `line`. Only meaningful inside the file's chamber, where its text is loaded. */
  function openCode(path: string, line: number): void {
    const data = currentData();
    if (data.kind !== "file" || data.chamber.path !== path) {
      runGated(() => enterFile(path)); // not loaded yet: take the normal chamber-load path
      return;
    }
    if (data.binary) panels.showCodeMessage(path, "Binary file — no preview.");
    else if (data.unavailable) panels.showCodeMessage(path, NOT_INCLUDED_MESSAGE);
    else panels.showCode(path, data.text, line);
    say(`Open ${path}:${line}`);
  }

  /** Runs effects. Selecting / opening only update the panels; entering loads data first. */
  function runEffects(effects: Effect[]): void {
    for (const e of effects) {
      if (e.type === "select") select(e.path);
      else if (e.type === "openCode") openCode(e.path, e.line);
      else {
        runGated(() => (e.type === "enterRoom" ? enterRoom(e.roomId) : enterFile(e.path)));
        return; // a level change ends this batch
      }
    }
  }

  /** Feeds one action to the state machine and applies what comes out. */
  function dispatch(action: Action, recenter = true): void {
    if (gate.busy) return;
    const result: StepResult = step(state, action, current().lookup);
    adopt(result.state, recenter);
    runEffects(result.effects);
  }

  /** Breadcrumb click: go up until the level at `depth` is on screen. */
  function jumpToDepth(depth: number): void {
    for (let i = state.stack.length; i > depth && !gate.busy; i--) dispatch({ type: "up" });
  }

  // ---- search ------------------------------------------------------------------------------
  let searchIndex: SearchIndex | null = null;
  let overlay: SearchOverlay | null = null;
  let opening = false;
  let helpOverlay: HelpOverlay | null = null;

  /** `?` or the Help button: open the key list (a second `?` closes it, see helpOverlay.ts). */
  function openHelpOverlay(): void {
    if (helpOverlay || overlay) return;
    stopHolding();
    helpOverlay = openHelp(root, () => {
      helpOverlay = null;
    });
  }

  async function openSearchOverlay(): Promise<void> {
    if (overlay || opening || gate.busy || helpOverlay) return;
    opening = true;
    try {
      searchIndex ??= await client.paths();
      if (gate.busy) return; // a level load started while we waited: do not open over it
      stopHolding();
      overlay = openSearch(
        root,
        searchIndex,
        (path, isDir) => void jumpTo(path, isDir),
        () => {
          overlay = null;
          draw((r) => r.invalidate());
        },
      );
    } catch (err) {
      say(`Search is unavailable: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      opening = false;
    }
  }

  /** Jumps anywhere: back to the overview, then down into the folder's room (and the file's chamber). */
  async function jumpTo(path: string, isDir: boolean): Promise<void> {
    const folder = isDir ? path : dirname(path);
    const room = dungeon.rooms.find((r) => r.folders.includes(folder));
    if (!room) return say(`No room found for ${path}`);
    const ran = await gate
      .run(async () => {
        // Load everything first so a failure leaves the explorer where it was.
        const interior = room.kind === "labyrinth" ? null : await client.roomInterior(room.id);
        const chamber = isDir || !interior ? null : await client.fileChamber(path);
        markExplored(room.id); // search is global; the target counts as explored once the jump is really happening
        adopt(
          step(state, { type: "jump", target: { kind: "overview" } }, current().lookup).state,
          true,
        );
        if (!interior) {
          // A labyrinth cannot be entered: walk to it on the overview and select it.
          const r = step(
            state,
            { type: "click", x: room.rect.x + 1, y: room.rect.y + 1 },
            current().lookup,
          );
          adopt(r.state, true);
          return runEffects(r.effects);
        }
        noteFiles(interior.files);
        descend(
          { kind: "room", roomId: room.id },
          buildInteriorView(interior.interior, signals.features),
          { kind: "room", interior: interior.interior },
        );
        if (chamber) {
          descend(
            { kind: "file", roomId: room.id, path },
            buildChamberView(chamber.chamber, ownGet(signals.features, path) ?? []),
            {
              kind: "file",
              chamber: chamber.chamber,
              text: chamber.text,
              binary: chamber.binary === true,
              unavailable: chamber.unavailable === true,
            },
          );
          say(`Jumped to ${path}`);
        } else {
          say(`Jumped to ${path || repoName}`);
        }
      })
      .catch((err: unknown) => {
        say(`Could not jump there: ${err instanceof Error ? err.message : String(err)}`);
        return true;
      });
    if (!ran) say("Still loading: try again in a moment.");
  }

  // ---- pointer: drag to pan, click to jump, wheel to zoom ------------------------------------
  const toTile = (clientX: number, clientY: number): { x: number; y: number } => {
    const r = canvas.getBoundingClientRect();
    const w = renderer.camera.screenToWorld(clientX - r.left, clientY - r.top);
    return { x: Math.floor(w.x), y: Math.floor(w.y) };
  };
  let last: { x: number; y: number } | null = null;
  let downAt: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    downAt = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!last) return;
    renderer.camera.panBy(e.clientX - last.x, e.clientY - last.y);
    last = { x: e.clientX, y: e.clientY };
    renderer.invalidate();
  };
  const onUp = (e: PointerEvent) => {
    const start = downAt;
    last = null;
    downAt = null;
    if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP_PX) return;
    // The camera stays put on a click so a double-click lands on the same tile both times.
    dispatch({ type: "click", ...toTile(e.clientX, e.clientY) }, false);
  };
  const onCancel = () => {
    last = null;
    downAt = null;
  };
  const onDouble = (e: MouseEvent) =>
    dispatch({ type: "click", ...toTile(e.clientX, e.clientY), double: true }, false);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("dblclick", onDouble);
  // Wheel zoom around the cursor. passive:false lets us stop the page itself from scrolling.
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    renderer.camera.zoomAt(
      e.clientX - r.left,
      e.clientY - r.top,
      Math.exp(-(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) * 0.0015),
    );
    renderer.invalidate();
  };
  canvas.addEventListener("wheel", onWheel, { passive: false });

  // ---- minimap: redraw when anything it shows changed; a click centers the camera there ------
  let minimapShown = true;
  let lastMini: {
    view: SceneView;
    fog: Uint8Array | null;
    px: number;
    py: number;
    cx: number;
    cy: number;
    zoom: number;
    w: number;
    h: number;
  } | null = null;
  const miniCtx = panels.minimapCanvas.getContext("2d");
  const updateMinimap = (): void => {
    if (!minimapShown || !miniCtx) return;
    const v = current();
    const cam = renderer.camera;
    const m = lastMini;
    if (
      m &&
      m.view === v &&
      m.fog === fogMask &&
      m.px === state.player.x &&
      m.py === state.player.y &&
      m.cx === cam.x &&
      m.cy === cam.y &&
      m.zoom === cam.zoom &&
      m.w === cam.viewW &&
      m.h === cam.viewH
    )
      return;
    lastMini = {
      view: v,
      fog: fogMask,
      px: state.player.x,
      py: state.player.y,
      cx: cam.x,
      cy: cam.y,
      zoom: cam.zoom,
      w: cam.viewW,
      h: cam.viewH,
    };
    drawMinimap(miniCtx, v.grid, state.player, fogMask, {
      x: cam.x,
      y: cam.y,
      w: cam.viewW / cam.scale,
      h: cam.viewH / cam.scale,
    });
  };
  const onMiniClick = (e: MouseEvent): void => {
    const r = panels.minimapCanvas.getBoundingClientRect();
    const g = current().grid;
    // The canvas may be shown at another size than its bitmap (CSS), so convert to bitmap pixels.
    const px = ((e.clientX - r.left) / r.width) * MINIMAP_SIZE;
    const py = ((e.clientY - r.top) / r.height) * MINIMAP_SIZE;
    const tile = minimapTileAt(minimapLayout(g.w, g.h, MINIMAP_SIZE), g.w, g.h, px, py);
    if (!tile) return;
    renderer.camera.centerOn(tile.x + 0.5, tile.y + 0.5);
    renderer.invalidate();
    if (on3d) r3d?.focusOn(tile.x, tile.y);
  };
  panels.minimapCanvas.addEventListener("click", onMiniClick);

  // ---- keyboard: walking, with key repeat ------------------------------------------------------
  // The browser's own auto-repeat rate depends on the operating system, so we ignore it
  // (`e.repeat`) and run our own timer: STEPS_PER_SECOND while a movement key is held.
  let held: { key: string; action: Action }[] = []; // most recently pressed last
  let delayTimer: ReturnType<typeof setTimeout> | undefined;
  let repeatTimer: ReturnType<typeof setInterval> | undefined;
  function stopTimers(): void {
    clearTimeout(delayTimer);
    clearInterval(repeatTimer);
    delayTimer = repeatTimer = undefined;
  }
  function stopHolding(): void {
    held = [];
    stopTimers();
  }
  function startRepeating(): void {
    stopTimers();
    delayTimer = setTimeout(() => {
      repeatTimer = setInterval(() => {
        const h = held[held.length - 1];
        if (h) dispatch(h.action);
      }, 1000 / STEPS_PER_SECOND);
    }, REPEAT_DELAY_MS);
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser shortcuts alone
    if (isTyping(e.target)) return; // the search box handles its own keys
    // A focused button keeps Enter and Space (they press it); every other key still drives the explorer.
    if (e.target instanceof HTMLButtonElement && (e.key === "Enter" || e.key === " ")) return;
    const cmd = keyCommand(e.key);
    if (!cmd) return;
    // The code view can take focus so its text scrolls with the arrow keys: let it have them.
    if (cmd.type === "move" && e.target instanceof HTMLElement && e.target.closest(".code-body"))
      return;
    e.preventDefault(); // no page scroll on arrows, no history-back on Backspace, no quick-find on "/"
    if (overlay || helpOverlay) return;
    switch (cmd.type) {
      case "help":
        if (!e.repeat) openHelpOverlay();
        return;
      case "zoom":
        if (on3d && r3d) {
          r3d.zoomBy(cmd.factor);
          return;
        }
        renderer.camera.zoomAt(renderer.camera.viewW / 2, renderer.camera.viewH / 2, cmd.factor);
        renderer.invalidate();
        return;
      case "search":
        if (!e.repeat) void openSearchOverlay();
        return;
      case "resetCamera":
        if (on3d && !e.repeat && r3d) {
          r3d.focusOn(state.player.x, state.player.y); // back over the player, then straight down
          r3d.resetCamera(tilesTall());
        }
        return;
      case "toggle":
        if (e.repeat) return;
        if (cmd.what === "view3d") {
          set3d(!on3d, true);
          return;
        }
        if (cmd.what === "legend") panels.toggleLegend();
        else if (cmd.what === "fog") setFog(!fogOn);
        else if (cmd.what === "layout") {
          if (layoutOpts) switchLayout(nextLayout(layoutOpts.layout));
        } else {
          minimapShown = !minimapShown;
          panels.toggleMinimap();
          lastMini = null; // repaint when it comes back
        }
        return;
      case "move": {
        if (e.repeat) return;
        const k = e.key.toLowerCase();
        held = [...held.filter((h) => h.key !== k), { key: k, action: cmd }];
        dispatch(cmd);
        startRepeating();
        return;
      }
      default:
        if (!e.repeat) dispatch(cmd);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const k = e.key.toLowerCase();
    held = held.filter((h) => h.key !== k);
    if (held.length === 0) stopTimers();
    else startRepeating();
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKeyUp);
  const saveProgress = (): void => explored.flush();
  window.addEventListener("pagehide", saveProgress); // the debounce may not have fired yet
  window.addEventListener("blur", stopHolding); // a key released in another window never reports keyup

  // The render loop: the browser calls us before each repaint; frame() skips work when nothing changed.
  let raf = 0;
  const loop = () => {
    if (on3d && r3d) r3d.frame();
    else renderer.frame();
    updateMinimap();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    stopHolding();
    overlay?.close();
    helpOverlay?.close();
    stopThemeWatch();
    window.removeEventListener("keydown", onKey);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", stopHolding);
    window.removeEventListener("pagehide", saveProgress);
    explored.flush();
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onCancel);
    canvas.removeEventListener("dblclick", onDouble);
    canvas.removeEventListener("wheel", onWheel);
    panels.minimapCanvas.removeEventListener("click", onMiniClick);
    panels.destroy();
    renderer.destroy();
    r3d?.destroy(); // frees its WebGL context: browsers allow only a few at a time
  };

  /**
   * Turns the 3D view on or off. The first time on, it makes the 3D canvas (just above the 2D one),
   * the layer the room names float in, and the 3D renderer, and hands them the scene on screen.
   * The hidden canvas keeps its size (visibility, not display), so the 2D camera still knows the view size.
   */
  function set3d(on: boolean, announce: boolean): void {
    if (on && !can3d) return;
    if (on && !r3d) {
      const c = document.createElement("canvas");
      c.className = "map-canvas map-canvas-3d";
      const layer = document.createElement("div");
      layer.className = "label-layer";
      canvas.after(c, layer);
      const r = new Renderer3D(c, layer);
      canvas3d = c;
      labelLayer = layer;
      r3d = r;
      r.setTheme(currentTheme());
      const v = current();
      r.setScene(v.grid, v.entities, v.labels);
      fogStamp = null; // apply the fog and the room overlays to the new renderer too
      syncFog();
      r.setPlayer(state.player.x, state.player.y);
      r.resetCamera(tilesTall());
      // The minimap's viewport box follows the 3D camera's focus.
      r.onCameraChange = () => {
        if (!on3d) return;
        renderer.camera.centerOn(r.focus.x, r.focus.y);
        renderer.invalidate();
      };
      // Drags and the wheel belong to the orbit controls; a click (no drag) still walks and enters.
      let downAt3d: { x: number; y: number } | null = null;
      c.addEventListener("pointerdown", (e) => {
        downAt3d = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      });
      c.addEventListener("pointerup", (e) => {
        const start = downAt3d;
        downAt3d = null;
        if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= CLICK_SLOP_PX) return;
        const t = r.pick(e.clientX, e.clientY);
        if (t) dispatch({ type: "click", ...t }, false);
      });
      c.addEventListener("dblclick", (e) => {
        const t = r.pick(e.clientX, e.clientY);
        if (t) dispatch({ type: "click", ...t, double: true }, false);
      });
    }
    on3d = on && r3d !== null;
    canvas.style.visibility = on3d ? "hidden" : "";
    if (canvas3d) canvas3d.style.visibility = on3d ? "" : "hidden";
    if (labelLayer) labelLayer.hidden = !on3d;
    toggle3d.set(on3d);
    save3dPref(on3d);
    renderer.invalidate();
    r3d?.invalidate();
    if (announce) say(on3d ? "3D view on" : "3D view off");
  }
}
