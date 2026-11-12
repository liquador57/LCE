// The layout switch (spec-layouts.md section 8): pure helpers, the `v` key, the help row and
// the snapshot field. The control's DOM behaviour is covered in e2e/layout.spec.ts (Vitest runs
// in Node here, without a DOM).
import { describe, expect, test } from "vitest";
import { layoutAnnouncement, layoutLabel, nextLayout } from "../../src/ui/layoutControl";
import { keyCommand } from "../../src/ui/explorer";
import { HELP_ROWS } from "../../src/ui/helpLogic";
import { buildSnapshotData, parseSnapshotData, type Snapshot } from "../../src/ui/snapshot";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";

describe("layout helpers", () => {
  test("nextLayout cycles procedural -> down -> right -> procedural", () => {
    expect(nextLayout("procedural")).toBe("down");
    expect(nextLayout("down")).toBe("right");
    expect(nextLayout("right")).toBe("procedural");
  });

  test("labels and announcements are exact", () => {
    expect(layoutLabel("procedural")).toBe("Procedural");
    expect(layoutLabel("down")).toBe("Direct ↓");
    expect(layoutLabel("right")).toBe("Direct →");
    expect(layoutAnnouncement("procedural")).toBe("Layout: procedural");
    expect(layoutAnnouncement("down")).toBe("Layout: direct, top-down");
    expect(layoutAnnouncement("right")).toBe("Layout: direct, left-to-right");
  });
});

describe("keys and help", () => {
  test("v switches the layout (l stays the legend)", () => {
    expect(keyCommand("v")).toEqual({ type: "toggle", what: "layout" });
    expect(keyCommand("V")).toEqual({ type: "toggle", what: "layout" });
    expect(keyCommand("l")).toEqual({ type: "toggle", what: "legend" });
  });

  test("the help list explains v", () => {
    expect(HELP_ROWS).toContainEqual({
      keys: ["v"],
      does: "Switch layout: procedural / direct ↓ / direct →",
    });
  });
});

describe("snapshot layout", () => {
  const tree = normalize(fixtureEntries(), { kind: "local", name: "sample" });
  const base = { tree, seed: "s", scan: {}, fog: false, texts: null };
  const parsed = (json: string): Snapshot => {
    const r = parseSnapshotData(json);
    if ("error" in r) throw new Error(r.error);
    return r;
  };

  test("a direct layout is kept", () => {
    const s = parsed(buildSnapshotData({ ...base, options: { layout: "down" } }));
    expect(s.options.layout).toBe("down");
  });

  test("procedural is left out (the default)", () => {
    const json = buildSnapshotData({ ...base, options: { layout: "procedural" } });
    expect(json).not.toContain("layout");
    expect(parsed(json).options.layout).toBeUndefined();
  });

  test("an unknown layout makes the snapshot invalid", () => {
    const json = buildSnapshotData({ ...base, options: {} }).replace(
      '"options":{}',
      '"options":{"layout":"diagonal"}',
    );
    expect("error" in parseSnapshotData(json)).toBe(true);
  });
});
