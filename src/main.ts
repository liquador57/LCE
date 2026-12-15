// Bootstrap: home screen (or a shared link) -> load a repo in the worker -> hand the dungeon to the
// explorer (ui/app.ts). Also keeps the page's #hash in step with what is on screen (src/link/link.ts).

import "./styles.css";
import { GENERATOR_VERSION, type GenOptions } from "./generator/generate";
import { bootPlan, defaultSeed, encodeLink, isWellFormedSeed, type LinkState } from "./link/link";
import { loadDungeon } from "./ui/loadFlow";
import type { Layout, SourceRef } from "./core/types";
import { LOCAL_LINK_NOTE, mountHome } from "./ui/home";
import { showExplorer, type ExplorerApi, type LayoutOptions } from "./ui/app";
import { layoutAnnouncement } from "./ui/layoutControl";
import { explorationKey } from "./ui/fog";
import { ScanFlow } from "./ui/scanFlow";
import { mountScanUi } from "./ui/scanUi";
import {
  OLD_GENERATOR_NOTICE,
  OLD_SNAPSHOT_NOTICE,
  TRUNCATED_NOTICE,
  showNotice,
} from "./ui/share";
import {
  SNAPSHOT_ELEMENT_ID,
  buildSnapshotData,
  buildSnapshotFromRunningApp,
  downloadHtml,
  parseSnapshotData,
  snapshotFilename,
} from "./ui/snapshot";
import { initTheme } from "./ui/theme";
import { WORKER_FAILED_MESSAGE, WorkerClient, WorkerError, type LoadSource } from "./worker/client";
import type { FeaturesData } from "./worker/protocol";
import { readFileList } from "./scanner/local";
import { mountHandControls, type HandControls } from "./hands/handControls";
import { mountSpikeCursor, type SpikeCursor } from "./hands/spike";

declare global {
  interface Window {
    /** Dev server only: loads a folder given as plain text files, like a dropped folder (used by the e2e test). */
    __lceLoadFixture?: (
      files: { path: string; content: string }[],
      rootName: string,
    ) => Promise<void>;
  }
}

/** Everything about a dungeon that a link carries besides the source. */
type Settings = Omit<LinkState, "src">;

/** Fresh settings for a repo opened without a link. The clock only picks the default seed, which is then written to the link. */
const freshSettings = (): Settings => ({
  seed: defaultSeed(Date.now()),
  fog: false,
  gv: GENERATOR_VERSION,
});

/** The generator options a link's overrides stand for. */
function genOptions(s: Settings): Partial<GenOptions> {
  const options: Partial<GenOptions> = {};
  if (s.rooms !== undefined) options.maxRooms = s.rooms;
  if (s.lab !== undefined) options.labyrinthNames = s.lab;
  if (s.layout !== undefined) options.layout = s.layout;
  return options;
}

/** The link state for what is on screen. GitHub sources use the resolved commit SHA, so the link reproduces this exact tree. */
function linkStateOf(source: SourceRef, s: Settings): LinkState {
  const src: LinkState["src"] =
    source.kind === "github"
      ? { kind: "gh", owner: source.owner, repo: source.repo, sha: source.sha }
      : { kind: "local" };
  const state: LinkState = { src, seed: s.seed, fog: s.fog, gv: GENERATOR_VERSION };
  if (s.rooms !== undefined) state.rooms = s.rooms;
  if (s.lab !== undefined) state.lab = s.lab;
  if (s.layout !== undefined) state.layout = s.layout;
  return state;
}

const app = document.getElementById("app");
if (app) {
  const root = app; // narrowed copy: `app` itself is not narrowed inside the async functions below
  initTheme(); // high contrast (saved choice or system setting) before anything is drawn
  const client = new WorkerClient();
  const plan = bootPlan(location.hash);
  /** For a `#src=local` link: the settings to use once the user drops the folder. */
  const pendingLocal: Settings | null = plan.kind === "local" ? withoutSrc(plan.state) : null;

  const home = mountHome(root, {
    onGithub: (input) => void run({ kind: "github", input }, freshSettings()),
    onLocal: (r) =>
      void run(
        { kind: "local", entries: r.entries, files: r.files, rootName: r.rootName },
        pendingLocal ?? freshSettings(),
        r.skipped, // entries the browser would not let us read: shown in the scan's "skipped" total
      ),
    onCancel: () => {
      cancelRequested = true; // checked between the load's steps (loadFlow.ts) ...
      client.cancelLoad(); // ... and this aborts a GitHub fetch still in flight. Either way run() lands on an idle home screen.
    },
  });
  // A crashed worker never answers: say so instead of leaving the page waiting.
  client.onFailed(() => {
    if (loaded) explorerApi?.say(WORKER_FAILED_MESSAGE);
    else {
      home.setProgress(null);
      home.setBusy(false);
      home.showError("worker_failed", WORKER_FAILED_MESSAGE);
    }
  });
  // Scan progress belongs to the scan chip, not to the home screen's load progress.
  client.onProgress((stage, done, total) => {
    if (stage === "scan") scanFlow?.onProgress(done ?? 0, total ?? 0);
    else home.setProgress(stage);
  });
  client.onScanUpdate((results) => scanFlow?.onUpdate(results));

  /** What is on screen now (needed to reseed without reloading anything). */
  let loaded: {
    name: string;
    source: SourceRef;
    signals: FeaturesData;
    settings: Settings;
  } | null = null;
  let disposeExplorer: (() => void) | null = null;
  /** The camera switch of the explorer on screen (never in a snapshot) and the temporary spike cursor. */
  let hands: { controls: HandControls; cursor: SpikeCursor } | null = null;
  const disposeHands = (): void => {
    hands?.controls.dispose(); // turns the camera off
    hands?.cursor.dispose();
    hands = null;
  };
  /** The content scan of the repo on screen, and the explorer's handle for feeding it new signals. */
  let scanFlow: ScanFlow | null = null;
  let explorerApi: ExplorerApi | null = null;
  let busy = false;
  /** Set by the Cancel button; reset when a load starts. */
  let cancelRequested = false;
  /** True when this page is a snapshot file: no network, no link in the address bar, no Share button. */
  let snapshotMode = false;

  /** Builds the snapshot file for what is on screen and starts its download. */
  async function exportSnapshot(
    includeText: boolean,
  ): Promise<{ filename: string; capped: boolean }> {
    const l = loaded;
    if (!l) throw new Error("Nothing is loaded.");
    const source = await client.exportSnapshot(includeText, l.settings.lab);
    const data = buildSnapshotData({
      tree: source.tree,
      seed: l.settings.seed,
      options: genOptions(l.settings),
      scan: source.scan,
      fog: l.settings.fog,
      texts: source.texts, // null unless the user ticked the box
    });
    const html = await buildSnapshotFromRunningApp(data);
    const filename = snapshotFilename(l.name, l.settings.seed);
    downloadHtml(filename, html);
    return { filename, capped: source.capped };
  }

  /** Shows the explorer for `dungeon` and writes the matching link to the address bar. */
  function show(
    dungeon: Awaited<ReturnType<WorkerClient["generate"]>>,
    l: NonNullable<typeof loaded>,
    /** After a layout switch: where to start, whether the switch keeps focus, what to announce. */
    after?: Pick<LayoutOptions, "focusRoom" | "focusSwitch" | "announce">,
  ): void {
    // Build the link first: if it ever threw, the old map would still be intact instead of a blank page.
    const link = snapshotMode ? null : encodeLink(linkStateOf(l.source, l.settings));
    disposeHands();
    disposeExplorer?.();
    // replaceState, never pushState: "Back" must leave the app, not step through every reroll.
    // (A snapshot file keeps its address bar as it is.)
    if (link !== null) history.replaceState(null, "", link);
    disposeExplorer = showExplorer(
      root,
      client,
      dungeon,
      l.name,
      l.signals,
      {
        seed: l.settings.seed,
        shareUrl: () => (l.source.kind === "github" ? location.href : null), // a local folder cannot be put in a link
        onSeed: (seed) => reseed(seed),
        sourceKind: l.source.kind,
        exportEnabled: import.meta.env.PROD, // the single-file bundle exists only in the built app
        exportSnapshot,
        isSnapshot: snapshotMode,
      },
      {
        key: explorationKey(l.source, l.settings.seed), // progress is kept per repo (commit) and seed
        enabled: l.settings.fog,
        onToggle: (fog) => {
          if (!loaded) return;
          loaded = { ...loaded, settings: { ...loaded.settings, fog } };
          if (!snapshotMode)
            history.replaceState(null, "", encodeLink(linkStateOf(loaded.source, loaded.settings)));
        },
      },
      (api) => {
        // (Re)mount the scan chip / banner in the new explorer; the running scan carries on.
        explorerApi = api;
        const flow = scanFlow;
        if (flow) flow.attach(mountScanUi(api.toolbar, api.layer, flow.handlers), api.say);
        // Hand tracking needs the hand pack from our own origin: never offered in a snapshot file.
        if (!snapshotMode) {
          const cursor = mountSpikeCursor(api.layer);
          const controls = mountHandControls(api.toolbar, api.layer, {
            say: api.say,
            onFrame: (f, ms) => cursor.onFrame(f, ms),
            onOff: () => cursor.hide(),
          });
          hands = { controls, cursor };
        }
      },
      {
        layout: l.settings.layout ?? "procedural",
        onChange: (next, focusRoom) => void relayout(next, focusRoom),
        ...after,
      },
    );
  }

  async function run(source: LoadSource, settings: Settings, readSkipped = 0): Promise<void> {
    if (busy) return;
    busy = true;
    cancelRequested = false;
    home.clearError();
    home.setBusy(true, source.kind === "github"); // only a GitHub fetch can be cancelled
    scanFlow?.dispose(); // a new source cancels the old scan
    scanFlow = null;
    try {
      // Cancel is honoured between steps too, so it also works during "Building dungeon…".
      const { summary, dungeon, signals } = await loadDungeon(
        client,
        {
          source,
          seed: settings.seed,
          options: genOptions(settings),
          labyrinthNames: settings.lab,
          now: Date.now(),
        },
        () => cancelRequested,
      );
      const name = summary.source.kind === "github" ? summary.source.repo : summary.source.name;
      home.destroy();
      loaded = { name, source: summary.source, signals, settings };
      const flow = new ScanFlow({
        client,
        kind: summary.source.kind,
        labyrinthNames: settings.lab,
        readSkipped,
        // Keep the latest signals so a reroll (which rebuilds the explorer) starts from them.
        onSignals: (next) => {
          if (loaded) loaded = { ...loaded, signals: next };
          explorerApi?.setSignals(next);
        },
      });
      scanFlow = flow;
      show(dungeon, loaded);
      void flow.begin(); // local: scans now; GitHub: asks first
      if (summary.truncated) showNotice(root, TRUNCATED_NOTICE);
      if (settings.gv !== GENERATOR_VERSION) showNotice(root, OLD_GENERATOR_NOTICE);
    } catch (e) {
      home.setProgress(null);
      home.setBusy(false);
      if (e instanceof WorkerError) {
        if (e.code !== "cancelled") home.showError(e.code, e.message, e.resetAt);
      } else {
        home.showError("internal", e instanceof Error ? e.message : String(e));
      }
    } finally {
      busy = false;
    }
  }

  /** Seed box / Reroll: regenerate the same repo with another seed and start again at the overview. */
  async function reseed(seed: string): Promise<boolean> {
    if (busy || !loaded) return false;
    // A lone surrogate would make the link impossible to write (it used to blank the page).
    if (!isWellFormedSeed(seed)) return false;
    busy = true;
    try {
      const settings: Settings = { ...loaded.settings, seed, gv: GENERATOR_VERSION };
      const dungeon = await client.generate(seed, genOptions(settings));
      loaded = { ...loaded, settings };
      show(dungeon, loaded);
      return true;
    } catch (e) {
      console.error("Could not regenerate the dungeon", e); // the old map stays on screen
      explorerApi?.say("Could not regenerate the dungeon with that seed.");
      return false;
    } finally {
      busy = false;
    }
  }

  /**
   * Layout switch: regenerate the same repo and seed in another layout (spec-layouts.md
   * section 8). Fog and explored rooms carry over (they are keyed by room id, not position);
   * the player starts on the overview centred on the room they were in.
   */
  async function relayout(next: Layout, focusRoom: string | undefined): Promise<void> {
    if (busy || !loaded) return;
    busy = true;
    const focusSwitch = document.activeElement?.closest(".layout-switch") != null;
    try {
      const settings: Settings = { ...loaded.settings };
      if (next === "procedural") delete settings.layout;
      else settings.layout = next;
      const dungeon = await client.generate(settings.seed, genOptions(settings));
      loaded = { ...loaded, settings };
      show(dungeon, loaded, {
        ...(focusRoom === undefined ? {} : { focusRoom }),
        focusSwitch,
        announce: layoutAnnouncement(next),
      });
    } catch (e) {
      console.error("Could not switch the layout", e); // the old map stays on screen
      explorerApi?.say("Could not switch the layout.");
    } finally {
      busy = false;
    }
  }

  /** Opens the snapshot embedded in this page: everything comes from it, nothing from the network. */
  async function bootSnapshot(json: string): Promise<void> {
    const snap = parseSnapshotData(json);
    if ("error" in snap) {
      home.showError("bad_input", snap.error);
      return;
    }
    busy = true;
    home.setBusy(true, false);
    try {
      const summary = await client.loadSnapshot(snap);
      const settings: Settings = { seed: snap.seed, fog: snap.fog, gv: snap.generatorVersion };
      if (snap.options.maxRooms !== undefined) settings.rooms = snap.options.maxRooms;
      if (snap.options.labyrinthNames !== undefined)
        settings.lab = [...snap.options.labyrinthNames];
      if (snap.options.layout === "down" || snap.options.layout === "right")
        settings.layout = snap.options.layout;
      const dungeon = await client.generate(settings.seed, genOptions(settings));
      const signals = await client
        .features(Date.now(), settings.lab)
        .catch(() => ({ features: {}, notes: [] }));
      home.destroy();
      snapshotMode = true;
      loaded = { name: snap.rootName, source: summary.source, signals, settings };
      show(dungeon, loaded); // no scan flow: the saved scan results are already in the worker
      if (summary.truncated) showNotice(root, TRUNCATED_NOTICE);
      if (snap.generatorVersion !== GENERATOR_VERSION) showNotice(root, OLD_SNAPSHOT_NOTICE);
    } catch (e) {
      home.setProgress(null);
      home.setBusy(false);
      home.showError("internal", e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }

  // ---- startup: a snapshot file carries its own data; otherwise the hash says what to open ------
  const snapshotEl = document.getElementById(SNAPSHOT_ELEMENT_ID);
  if (snapshotEl) {
    void bootSnapshot(snapshotEl.textContent ?? "");
  } else if (plan.kind === "error") {
    home.showError("bad_input", plan.message);
  } else if (plan.kind === "local") {
    home.setNote(LOCAL_LINK_NOTE);
  } else if (plan.kind === "gh") {
    const { src } = plan.state;
    if (src.kind === "gh") {
      // `owner/repo@sha` is the shorthand parseGithubInput already understands; the worker pins the same commit.
      void run(
        { kind: "github", input: `${src.owner}/${src.repo}@${src.sha}` },
        withoutSrc(plan.state),
      );
    }
  }

  // Test hook. `import.meta.env.DEV` is false in production builds, so this code is removed from them.
  if (import.meta.env.DEV) {
    window.__lceLoadFixture = async (files, rootName) => {
      const list = files.map((f) => {
        const file = new File([f.content], f.path.split("/").pop() ?? f.path);
        // webkitRelativePath is read-only and normally set by the browser's folder picker.
        Object.defineProperty(file, "webkitRelativePath", { value: `${rootName}/${f.path}` });
        return file;
      });
      const r = readFileList(list);
      await run(
        { kind: "local", entries: r.entries, files: r.files, rootName: r.rootName },
        pendingLocal ?? freshSettings(),
        r.skipped,
      );
    };
  }
}

/** A link's state without its source (the source is loaded separately). */
function withoutSrc(state: LinkState): Settings {
  const s: Settings = { seed: state.seed, fog: state.fog, gv: state.gv };
  if (state.rooms !== undefined) s.rooms = state.rooms;
  if (state.lab !== undefined) s.lab = state.lab;
  if (state.layout !== undefined) s.layout = state.layout;
  return s;
}
