import { describe, expect, test } from "vitest";
import { checkDist } from "../../scripts/checkDist.mjs";

const SHA = "a".repeat(64);
const INDEX =
  '<html><head><script type="module" crossorigin src="./assets/index-1.js"></script>' +
  '<link rel="stylesheet" crossorigin href="./assets/index-1.css"></head><body></body></html>';
const GOOD = [
  "index.html",
  "assets/index-1.js",
  "assets/index-1.css",
  "hands/tracker.worker-Ab_9.js",
  "hands/wasm/vision_wasm_internal.js",
  "hands/wasm/vision_wasm_internal.wasm",
  "hands/hand_landmarker.task",
  "hands/MODEL.md",
].map((path) => ({ path, size: 1 }));
const text = () => "plain";
const run = (
  listing = GOOD,
  index = INDEX,
  read: (p: string) => string = text,
  sha = SHA,
): string[] => checkDist(listing, index, read, sha, SHA);

describe("checkDist", () => {
  test("a good build passes", () => {
    expect(run()).toEqual([]);
  });

  test("a second script or stylesheet is a problem", () => {
    const two = INDEX.replace("</head>", '<script src="./assets/x.js"></script></head>');
    expect(run(GOOD, two)).toContain("index.html links 2 scripts (want 1)");
    expect(run([...GOOD, { path: "assets/more.css", size: 1 }])).toContain(
      "assets/ has 2 .css files (want 1)",
    );
  });

  test("a missing or wrong model, a missing runtime, a shipped dev runtime", () => {
    const noModel = GOOD.filter((f) => !f.path.endsWith(".task"));
    expect(run(noModel)).toContain("hands/hand_landmarker.task is missing");
    expect(run(GOOD, INDEX, text, "b".repeat(64))).toContain(
      "hands/hand_landmarker.task is not the pinned model",
    );
    const noWasm = GOOD.filter((f) => !f.path.endsWith(".wasm"));
    expect(run(noWasm)).toContain("hands/wasm/vision_wasm_internal.wasm is missing");
    const dev = [...GOOD, { path: "hands/wasm/vision_wasm_module_internal.wasm", size: 1 }];
    expect(run(dev)).toContain(
      "hands/wasm/vision_wasm_module_internal.wasm is dev-only but shipped",
    );
  });

  test("a reference to a CDN is a problem", () => {
    const read = (p: string) =>
      p.endsWith(".js") && p.startsWith("assets") ? "https://cdn.jsdelivr.net/npm/x" : "plain";
    expect(run(GOOD, INDEX, read)).toContain("assets/index-1.js refers to a CDN");
  });
});
