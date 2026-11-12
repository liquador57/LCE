import "./styles.css";
import { mountHome } from "./ui/home";
import { WorkerClient, WorkerError, type LoadSource } from "./worker/client";
import type { Dungeon } from "./core/types";
import { rasterizeDungeon } from "./render/raster";
import { Renderer, type Entity, type Label } from "./render/renderer";

// Temporary fixed seed; a later task adds seed links.
const SEED = "lce-1";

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
      const name = summary.source.kind === "github" ? summary.source.repo : summary.source.name;
      home.destroy();
      showOverview(root, dungeon, name); // disposer unused until levels can switch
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

/** Shows the overview map: one full-viewport canvas, drag to pan, wheel (or +/-) to zoom. */
/** Returns a disposer that removes every listener it added, stops the loop and frees the renderer. */
function showOverview(root: HTMLElement, dungeon: Dungeon, repoName: string): () => void {
  const canvas = document.createElement("canvas");
  canvas.className = "map-canvas";
  const back = document.createElement("button");
  back.type = "button";
  back.className = "back-btn";
  back.textContent = "← New repo";
  back.addEventListener("click", () => location.reload()); // simplest way back to the home screen
  root.replaceChildren(canvas, back); // the canvas must be in the page before the renderer measures it

  const labels: Label[] = [];
  const entities: Entity[] = [];
  for (const room of dungeon.rooms) {
    const { x, y, w, h } = room.rect;
    const cx = x + Math.floor(w / 2);
    const folder = (room.folders[0] ?? room.id).split("/").pop() ?? room.id;
    const text =
      room.kind === "entrance"
        ? repoName
        : room.kind === "labyrinth"
          ? `${folder} (labyrinth)`
          : folder;
    labels.push({ x: cx + 0.5, y, text }); // centered above the room's top wall
    if (room.kind === "labyrinth")
      entities.push({ kind: "labyrinth", x: cx, y: y + Math.floor(h / 2) });
  }

  const renderer = new Renderer(canvas);
  renderer.setScene(rasterizeDungeon(dungeon), entities, labels);
  const entrance = dungeon.rooms.find((r) => r.kind === "entrance") ?? dungeon.rooms[0];
  if (entrance) {
    const px = entrance.rect.x + Math.floor(entrance.rect.w / 2);
    const py = entrance.rect.y + Math.floor(entrance.rect.h / 2);
    renderer.setPlayer(px, py);
    renderer.camera.centerOn(px + 0.5, py + 0.5);
  }

  // Drag to pan: pointer capture keeps events coming even if the cursor leaves the canvas.
  let last: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => {
    last = { x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent) => {
    if (!last) return;
    renderer.camera.panBy(e.clientX - last.x, e.clientY - last.y);
    last = { x: e.clientX, y: e.clientY };
    renderer.invalidate();
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  const endDrag = () => {
    last = null;
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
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
  const onKey = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave browser zoom shortcuts alone
    const f = e.key === "+" || e.key === "=" ? 1.25 : e.key === "-" ? 0.8 : 0;
    if (f === 0) return;
    renderer.camera.zoomAt(renderer.camera.viewW / 2, renderer.camera.viewH / 2, f);
    renderer.invalidate();
  };
  window.addEventListener("keydown", onKey);

  // The render loop: the browser calls us before each repaint; frame() skips work when nothing changed.
  let raf = 0;
  const loop = () => {
    renderer.frame();
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener("keydown", onKey);
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", endDrag);
    canvas.removeEventListener("pointercancel", endDrag);
    canvas.removeEventListener("wheel", onWheel);
    renderer.destroy();
  };
}
