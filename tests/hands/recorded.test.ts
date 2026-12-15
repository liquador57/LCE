// Replays every landmark recording in tests/fixtures/hands/ through the gesture state machine and checks
// the events against the `<name>.expected.json` next to it: how many of each event (cursor moves aside).
//
// To add a real recording: in the dev build, turn on the camera, press "Record 5 s", perform ONE gesture
// as described in the file name, and save the download here with a matching .expected.json.

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { gestureConfig, initialGestures, stepGestures } from "../../src/hands/gestures";
import { parseFrames } from "../../src/hands/recorder";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "hands");
const files = readdirSync(DIR).filter((f) => f.endsWith(".json") && !f.endsWith(".expected.json"));

describe("recorded gestures", () => {
  test("there is at least one recording", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    test(file, () => {
      const frames = parseFrames(readFileSync(join(DIR, file), "utf8"));
      if ("error" in frames) throw new Error(frames.error);
      const expected = JSON.parse(
        readFileSync(join(DIR, file.replace(/\.json$/, ".expected.json")), "utf8"),
      ) as { view: { w: number; h: number }; counts: Record<string, number> };
      const cfg = gestureConfig(expected.view);
      let s = initialGestures();
      const counts: Record<string, number> = {};
      for (const f of frames) {
        const r = stepGestures(s, f, cfg);
        s = r.s;
        for (const e of r.events)
          if (e.type !== "cursor") counts[e.type] = (counts[e.type] ?? 0) + 1;
      }
      for (const [type, n] of Object.entries(expected.counts))
        expect(counts[type] ?? 0, type).toBe(n);
    });
  }
});
