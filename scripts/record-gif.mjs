/* global process, console, fetch, setTimeout -- Node globals; this file is not covered by the TypeScript config */
// Records docs/media/demo.gif (and docs/media/overview.png) from the real app. Dev-only; nothing here ships.
//
//   node scripts/record-gif.mjs
//
// How it works: build the app, serve the build with `vite preview` on port 5182, drive Chromium through the
// real UI with Playwright (choosing the sample repo folder through the home screen's folder input, walking,
// opening a file, toggling fog, searching), grab PNG screenshots, then stitch them into a GIF with `gifenc`.
// The run is scripted, so the GIF is reproducible (apart from the random seed name the app picks).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import gifenc from "gifenc"; // CommonJS package: take the functions off the default export
import pngjs from "pngjs";

const { GIFEncoder, applyPalette, quantize } = gifenc;
const { PNG } = pngjs;

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "sample-repo");
const OUT_DIR = join(ROOT, "docs", "media");
const PORT = 5182; // 5173 is the everyday dev server and 5180/5181 belong to the e2e tests
const WIDTH = 960;
const HEIGHT = 540;

/** One frame costs 1000/FPS ms; `hold` repeats a still frame's duration instead of duplicating pixels. */
const FPS = 10;
const FRAME_MS = 1000 / FPS;

const vite = join(ROOT, "node_modules", "vite", "bin", "vite.js");

// 1. Build, so the GIF shows exactly what gets deployed.
const build = spawnSync(process.execPath, [vite, "build"], { cwd: ROOT, stdio: "inherit" });
if (build.status !== 0) throw new Error("build failed");

// 2. Serve the build.
const server = spawn(process.execPath, [vite, "preview", "--port", String(PORT), "--strictPort"], {
  cwd: ROOT,
  stdio: "ignore",
});
const stopServer = () => server.kill();
process.on("exit", stopServer);

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("preview server did not start");
}

/** { png: Buffer, ms: number } entries, in order. */
const frames = [];
/** Clicks a Places-list button by dispatching the click: at this small size the legend panel sits over the list. */
const press = (loc) => loc.evaluate((el) => el.click());
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

try {
  await waitForServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({
    viewport: { width: WIDTH, height: HEIGHT },
    deviceScaleFactor: 1,
  });
  page.on("pageerror", (e) => console.error("page error:", e.message));

  /** Takes one screenshot that stays on screen for `ms` milliseconds. */
  const snap = async (ms = FRAME_MS) => frames.push({ png: await page.screenshot(), ms });
  /** Takes `n` screenshots spaced about one frame apart (the page keeps animating between them). */
  const burst = async (n) => {
    for (let i = 0; i < n; i++) {
      await snap();
      await pause(FRAME_MS * 0.6);
    }
  };
  /** Holds a key down for `ms`, taking a screenshot every frame while it is down. */
  const walk = async (key, n) => {
    await page.keyboard.down(key);
    for (let i = 0; i < n; i++) {
      await pause(FRAME_MS * 0.5);
      await snap();
    }
    await page.keyboard.up(key);
  };

  // Home screen.
  await page.goto(`http://localhost:${PORT}/`);
  await page.locator('input[type="file"]').waitFor({ state: "attached" });
  await pause(400);
  await snap(1400);

  // Choose the sample folder; wait until the scan finished so the signals (traps, monsters) are on the map.
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await page.locator("canvas.map-canvas").waitFor();
  await page.locator(".scan-chip", { hasText: "Scan complete" }).waitFor();
  await pause(500);
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, "overview.png"), await page.screenshot());
  await snap(1500);

  // Walk around the overview.
  await walk("ArrowRight", 5);
  await walk("ArrowDown", 5);
  await burst(2);

  // Walk into a room (the Places list is the reliable way to pick one), then look around its interior.
  await press(page.locator(".place-btn", { hasText: /^Enter src\/util \(/ }));
  await pause(300);
  await burst(3);
  await walk("ArrowUp", 4);
  await walk("ArrowRight", 4);
  await snap(900);

  // Into a file chamber: chests (functions) and traps (TODOs), then the code view.
  await press(page.locator(".place-btn", { hasText: /^Open src\/util\/strings\.ts$/ }));
  await pause(500);
  await snap(1200);
  await press(page.locator(".place-btn", { hasText: /^TODO, line \d+$/ }).first());
  await pause(300);
  await snap(1500);
  await press(page.locator(".place-btn", { hasText: /^Function upper, line 2$/ }));
  await pause(300);
  await snap(1200);

  // Back up to the overview.
  await page.keyboard.press("Escape");
  await pause(300);
  await burst(2);
  await page.keyboard.press("Escape");
  await pause(300);
  await snap(700);

  // Fog of war on, then step into an unexplored room to reveal it.
  await page.keyboard.press("f");
  await pause(300);
  await snap(1500);
  await press(page.locator(".place-btn", { hasText: /^Unexplored passage to / }).first());
  await pause(400);
  await burst(3);
  await snap(1000);
  await page.keyboard.press("Escape");
  await pause(300);
  await snap(1000);
  await page.keyboard.press("f");
  await pause(300);
  await snap(800);

  // Search for a file and jump to it.
  await page.keyboard.press("/");
  await pause(200);
  await snap(500);
  for (const ch of "engine") {
    await page.keyboard.type(ch);
    await pause(FRAME_MS * 0.5);
    await snap(FRAME_MS * 1.2);
  }
  await snap(900);
  await page.keyboard.press("Enter");
  await pause(500);
  await burst(3);
  await snap(1800);

  await browser.close();
} finally {
  stopServer();
}

// Set LCE_DUMP_FRAMES=<dir> to also save every frame as a PNG (handy for checking the take).
if (process.env.LCE_DUMP_FRAMES) {
  mkdirSync(process.env.LCE_DUMP_FRAMES, { recursive: true });
  frames.forEach((f, i) =>
    writeFileSync(join(process.env.LCE_DUMP_FRAMES, `f${String(i).padStart(2, "0")}.png`), f.png),
  );
}

// 3. Stitch. Each frame gets its own 256-colour palette (the screens are mostly flat colours, so this is
// both accurate and small after LZW compression). Delays are in milliseconds.
const gif = GIFEncoder();
for (const { png, ms } of frames) {
  const { data } = PNG.sync.read(png);
  const rgba = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const palette = quantize(rgba, 256);
  gif.writeFrame(applyPalette(rgba, palette), WIDTH, HEIGHT, { palette, delay: Math.round(ms) });
}
gif.finish();
const out = join(OUT_DIR, "demo.gif");
writeFileSync(out, gif.bytes());
const seconds = frames.reduce((t, f) => t + f.ms, 0) / 1000;
console.log(
  `${frames.length} frames, ${seconds.toFixed(1)} s, ${(statSync(out).size / 1e6).toFixed(2)} MB -> ${out}`,
);
