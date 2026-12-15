// Bootstrap: home screen (or a shared link, or a snapshot file) -> load a repo in the worker -> lay out its
// folders -> hand the layout to the explorer (ui/explorerApp.ts). Also keeps the page's #hash in step with
// the selected folder (src/link/link.ts), and mounts the camera switch (src/hands).

import "./styles.css";
import type { SourceRef } from "./core/types";
import { HandsLink, mountHands } from "./hands/handsUi";
import type { GridLayout } from "./layout/types";
import { LAYOUT_VERSION } from "./layout/grid";
import { bootPlan, encodeLink, type LinkState } from "./link/link";
import { readFileList } from "./scanner/local";
import { showCodeExplorer, type ExplorerApi } from "./ui/explorerApp";
import { LOCAL_LINK_NOTE, mountHome } from "./ui/home";
import { loadExplorer } from "./ui/loadFlow";
import {
  OLD_LAYOUT_NOTICE,
  OLD_SNAPSHOT_NOTICE,
  TRUNCATED_NOTICE,
  mountLinkTools,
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

declare global {
  interface Window {
    /** Dev server only: loads a folder given as plain text files, like a dropped folder (used by the e2e tests). */
    __lceLoadFixture?: (
      files: { path: string; content: string }[],
      rootName: string,
    ) => Promise<void>;
  }
}

/** Everything a link carries besides the source. */
type Settings = Omit<LinkState, "src">;

/** The link state for what is on screen. GitHub sources use the resolved commit SHA, so the link reproduces this exact tree. */
function linkStateOf(source: SourceRef, s: Settings): LinkState {
  const src: LinkState["src"] =
    source.kind === "github"
      ? { kind: "gh", owner: source.owner, repo: source.repo, sha: source.sha }
      : { kind: "local" };
  const state: LinkState = { src, lv: LAYOUT_VERSION };
  if (s.focus !== undefined) state.focus = s.focus;
  if (s.collapsed !== undefined) state.collapsed = s.collapsed;
  return state;
}

/** A link's state without its source (the source is loaded separately). */
function withoutSrc(state: LinkState): Settings {
  const s: Settings = {};
  if (state.lv !== undefined) s.lv = state.lv;
  if (state.focus !== undefined) s.focus = state.focus;
  if (state.collapsed !== undefined) s.collapsed = state.collapsed;
  return s;
}

const app = document.getElementById("app");
if (app) {
  const root = app; // narrowed copy: `app` itself is not narrowed inside the async functions below
  initTheme(); // high contrast (saved choice or system setting) before anything is drawn
  const client = new WorkerClient();
  const plan = bootPlan(location.hash);
  /** For a `#src=local` link: the settings to use once the user drops the folder. */
  const pendingLocal: Settings | null = plan.kind === "local" ? withoutSrc(plan.state) : null;

  /** What is on screen. */
  let loaded: { name: string; source: SourceRef; settings: Settings } | null = null;
  let disposeExplorer: (() => void) | null = null;
  let hands: HandsLink | null = null;
  let busy = false;
  /** Set by the Cancel button; reset when a load starts. */
  let cancelRequested = false;
  /** True when this page is a snapshot file: no network, no link in the address bar, no camera. */
  let snapshotMode = false;

  const home = mountHome(root, {
    onGithub: (input) => void run({ kind: "github", input }, {}),
    onLocal: (r) =>
      void run(
        { kind: "local", entries: r.entries, files: r.files, rootName: r.rootName },
        pendingLocal ?? {},
      ),
    onCancel: () => {
      cancelRequested = true; // checked between the load's steps (loadFlow.ts) ...
      client.cancelLoad(); // ... and this aborts a GitHub fetch still in flight.
    },
  });
  // A crashed worker never answers: say so instead of leaving the page waiting.
  client.onFailed(() => {
    if (loaded) explorerSay?.(WORKER_FAILED_MESSAGE);
    else {
      home.setProgress(null);
      home.setBusy(false);
      home.showError("worker_failed", WORKER_FAILED_MESSAGE);
    }
  });
  client.onProgress((stage) => home.setProgress(stage));
  let explorerSay: ((text: string) => void) | null = null;

  /** Writes the link for what is on screen (never in a snapshot: its address bar stays as it is). */
  const writeLink = (): void => {
    if (!loaded || snapshotMode) return;
    history.replaceState(null, "", encodeLink(linkStateOf(loaded.source, loaded.settings)));
  };

  /** Builds the snapshot file for what is on screen and starts its download. */
  async function exportSnapshot(
    includeText: boolean,
  ): Promise<{ filename: string; capped: boolean }> {
    const l = loaded;
    if (!l) throw new Error("Nothing is loaded.");
    const source = await client.exportSnapshot(includeText, l.settings.collapsed);
    const input: Parameters<typeof buildSnapshotData>[0] = {
      tree: source.tree,
      scan: source.scan,
      texts: source.texts, // null unless the user ticked the box
    };
    if (l.settings.collapsed !== undefined) input.collapsedNames = l.settings.collapsed;
    if (l.settings.focus !== undefined) input.focus = l.settings.focus;
    const html = await buildSnapshotFromRunningApp(buildSnapshotData(input));
    const filename = snapshotFilename(l.name, new Date().toISOString().slice(0, 10));
    downloadHtml(filename, html);
    return { filename, capped: source.capped };
  }

  /** Shows the explorer for `layout`. */
  function show(layout: GridLayout, l: NonNullable<typeof loaded>): void {
    hands?.dispose(); // turns the camera off
    hands = null;
    disposeExplorer?.();
    writeLink();
    const opts: Parameters<typeof showCodeExplorer>[5] = {
      onSelect: (id) => {
        if (!loaded) return;
        const settings = { ...loaded.settings };
        if (id === null) delete settings.focus;
        else settings.focus = id;
        loaded = { ...loaded, settings };
        writeLink();
      },
    };
    if (l.settings.focus !== undefined) opts.focus = l.settings.focus;
    disposeExplorer = showCodeExplorer(
      root,
      client,
      layout,
      l.name,
      () => location.assign(location.pathname), // "← New repo": a fresh home screen
      opts,
      (api: ExplorerApi) => {
        explorerSay = api.say;
        mountLinkTools(api.toolbar, {
          shareUrl: () => (l.source.kind === "github" ? location.href : null), // a local folder cannot be put in a link
          say: api.say,
          sourceKind: l.source.kind,
          exportEnabled: import.meta.env.PROD, // the single-file bundle exists only in the built app
          exportSnapshot,
          isSnapshot: snapshotMode,
        });
        // Hand tracking needs the hand pack from our own origin: never offered in a snapshot file.
        if (!snapshotMode) hands = mountHands(api);
      },
    );
  }

  async function run(source: LoadSource, settings: Settings): Promise<void> {
    if (busy) return;
    busy = true;
    cancelRequested = false;
    home.clearError();
    home.setBusy(true, source.kind === "github"); // only a GitHub fetch can be cancelled
    try {
      const { summary, layout } = await loadExplorer(
        client,
        { source, collapsedNames: settings.collapsed },
        () => cancelRequested,
      );
      const name = summary.source.kind === "github" ? summary.source.repo : summary.source.name;
      home.destroy();
      loaded = { name, source: summary.source, settings };
      show(layout, loaded);
      if (summary.truncated) showNotice(root, TRUNCATED_NOTICE);
      if (settings.lv !== undefined && settings.lv !== LAYOUT_VERSION)
        showNotice(root, OLD_LAYOUT_NOTICE);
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
      const settings: Settings = {};
      if (snap.collapsedNames !== undefined) settings.collapsed = snap.collapsedNames;
      if (snap.focus !== undefined) settings.focus = snap.focus;
      const layout = await client.layout(settings.collapsed);
      home.destroy();
      snapshotMode = true;
      loaded = { name: snap.rootName, source: summary.source, settings };
      show(layout, loaded);
      if (summary.truncated) showNotice(root, TRUNCATED_NOTICE);
      if (snap.layoutVersion !== LAYOUT_VERSION) showNotice(root, OLD_SNAPSHOT_NOTICE);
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
        pendingLocal ?? {},
      );
    };
  }
}
