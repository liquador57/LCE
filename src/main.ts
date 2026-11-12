// Bootstrap: home screen -> load a repo in the worker -> hand the dungeon to the explorer (ui/app.ts).

import "./styles.css";
import { mountHome } from "./ui/home";
import { showExplorer } from "./ui/app";
import { WorkerClient, WorkerError, type LoadSource } from "./worker/client";
import { readFileList } from "./scanner/local";

// Temporary fixed seed; a later task adds seed links.
const SEED = "lce-1";

declare global {
  interface Window {
    /** Dev server only: loads a folder given as plain text files, like a dropped folder (used by the e2e test). */
    __lceLoadFixture?: (files: { path: string; content: string }[], rootName: string) => Promise<void>;
  }
}

const app = document.getElementById("app");
if (app) {
  const root = app; // narrowed copy: `app` itself is not narrowed inside the async function below
  const client = new WorkerClient();

  const home = mountHome(root, {
    onGithub: (input) => void run({ kind: "github", input }),
    onLocal: (r) =>
      void run({ kind: "local", entries: r.entries, files: r.files, rootName: r.rootName }),
  });
  client.onProgress((stage) => home.setProgress(stage));

  let busy = false;
  async function run(source: LoadSource): Promise<void> {
    if (busy) return;
    busy = true;
    home.clearError();
    home.setBusy(true);
    try {
      const summary = await client.load(source);
      const dungeon = await client.generate(SEED);
      // Signals are decoration: if they fail, the map still opens without them.
      const signals = await client.features(Date.now()).catch(() => ({ features: {}, notes: [] }));
      const name = summary.source.kind === "github" ? summary.source.repo : summary.source.name;
      home.destroy();
      showExplorer(root, client, dungeon, name, signals); // disposer unused until the app can leave the map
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
      await run({ kind: "local", entries: r.entries, files: r.files, rootName: r.rootName });
    };
  }
}
