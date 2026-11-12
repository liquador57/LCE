import "./styles.css";
import { mountHome } from "./ui/home";
import { WorkerClient, WorkerError, type LoadSource } from "./worker/client";

// Temporary fixed seed; a later task adds seed links.
const SEED = "lce-1";

const app = document.getElementById("app");
if (app) {
  const root = app; // narrowed copy: `app` itself is not narrowed inside the async function below
  const client = new WorkerClient();

  const home = mountHome(root, {
    onGithub: (input) => void run({ kind: "github", input }),
    onLocal: (r) => void run({ kind: "local", entries: r.entries, files: r.files, rootName: r.rootName }),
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
      console.log("dungeon", dungeon);
      const name = summary.source.kind === "github" ? summary.source.repo : summary.source.name;
      home.destroy();
      // Placeholder until the renderer arrives in the next task.
      const p = document.createElement("p");
      p.textContent = `${name}: ${summary.fileCount} files, ${dungeon.rooms.length} rooms`;
      root.replaceChildren(p);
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
}
