import { describe, expect, test } from "vitest";
import type { Command } from "../../src/input/commands";
import { buildLayout } from "../../src/layout/build";
import { cardRect, indexCards } from "../../src/layout/hit";
import { normalize } from "../../src/scanner/normalize";
import {
  fitRect,
  panBy,
  screenToWorld,
  worldToScreen,
  zoomAt,
  MAX_ZOOM,
  MIN_ZOOM,
} from "../../src/view/camera";
import {
  describeCard,
  dimmedByFilter,
  initialView,
  reduce,
  subtreeRect,
  type ViewState,
} from "../../src/view/state";
import { fixtureEntries } from "../helpers/fixture";

const layout = buildLayout(normalize(fixtureEntries(), { kind: "local", name: "s" }), "sample");
const index = indexCards(layout.cards);
const view = { w: 1280, h: 720 };
const ctx = { index, view };
const start = (): ViewState => initialView({ x: -40, y: -40, zoom: 1 });

/** Runs commands; returns the last state and every effect. */
function run(cmds: Command[], s = start()) {
  const effects: ReturnType<typeof reduce>["effects"] = [];
  for (const c of cmds) {
    const r = reduce(s, c, ctx);
    s = r.state;
    effects.push(...r.effects);
  }
  return { s, effects };
}

/** Screen point at the middle of a card for the given camera. */
const middle = (s: ViewState, id: string) => {
  const r = cardRect(index.byId.get(id)!);
  return worldToScreen(s.camera, r.x + r.w / 2, r.y + r.h / 2);
};

describe("camera", () => {
  test("zoomAt keeps the point under the cursor and clamps", () => {
    const c = { x: 10, y: 20, zoom: 1 };
    const before = screenToWorld(c, 300, 200);
    const after = zoomAt(c, 300, 200, 1.7);
    const w = screenToWorld(after, 300, 200);
    expect(w.x).toBeCloseTo(before.x);
    expect(w.y).toBeCloseTo(before.y);
    expect(zoomAt(c, 0, 0, 1000).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(c, 0, 0, 1e-6).zoom).toBe(MIN_ZOOM);
  });

  test("panBy moves the content with the pointer", () => {
    const c = panBy({ x: 0, y: 0, zoom: 2 }, 100, -50);
    expect(worldToScreen(c, 0, 0)).toEqual({ x: 100, y: -50 });
  });

  test("fitRect shows the whole rectangle", () => {
    const r = { x: 100, y: 50, w: 4000, h: 1000 };
    const c = fitRect(r, view, 40);
    const a = worldToScreen(c, r.x, r.y);
    const b = worldToScreen(c, r.x + r.w, r.y + r.h);
    expect(a.x).toBeGreaterThanOrEqual(39.9);
    expect(b.x).toBeLessThanOrEqual(1240.1);
    expect(a.y).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeLessThanOrEqual(720);
  });
});

describe("reduce", () => {
  test("activate selects a card, a second activate opens its file sheet", () => {
    const s0 = start();
    const p = middle(s0, "docs");
    const { s, effects } = run([
      { type: "activate", ...p },
      { type: "activate", ...p },
    ]);
    expect(s.selected).toBe("docs");
    expect(s.sheet).toBe("docs");
    expect(effects).toContainEqual({ type: "loadFolderFiles", cardId: "docs" });
    expect(effects.filter((e) => e.type === "announce")).toHaveLength(1);
  });

  test("a card under 48 px on screen is zoomed to instead of opened", () => {
    const s0 = initialView({ x: -40, y: -40, zoom: 0.2 }); // cards are 27 px tall
    const p = middle(s0, "src");
    const { s, effects } = run([{ type: "activate", ...p }], s0);
    expect(s.selected).toBe("src");
    expect(s.focused).toBe("src");
    expect(s.sheet).toBeNull();
    expect(s.camera.zoom).toBeGreaterThan(0.2);
    expect(effects).toContainEqual({ type: "animateCamera" });
  });

  test("activating empty space does nothing", () => {
    expect(run([{ type: "activate", x: 5000, y: 5000 }]).s).toEqual(start());
  });

  test("back unwinds file, sheet, focus, selection, then nothing", () => {
    const p = middle(start(), "docs");
    let { s } = run([
      { type: "activate", ...p },
      { type: "activate", ...p },
      { type: "focusSelected" },
      { type: "openFile", path: "docs/api.md" },
    ]);
    expect([s.file, s.sheet, s.focused, s.selected]).toEqual([
      "docs/api.md",
      "docs",
      "docs",
      "docs",
    ]);
    const steps: (string | null)[][] = [];
    for (let i = 0; i < 5; i++) {
      s = reduce(s, { type: "back" }, ctx).state;
      steps.push([s.file, s.sheet, s.focused, s.selected]);
    }
    expect(steps).toEqual([
      [null, "docs", "docs", "docs"],
      [null, null, "docs", "docs"],
      [null, null, null, "docs"],
      [null, null, null, null],
      [null, null, null, null],
    ]);
  });

  test("selecting another card closes the sheet of the first", () => {
    const s0 = start();
    const { s } = run([
      { type: "activate", ...middle(s0, "docs") },
      { type: "activateSelected" },
      { type: "activate", ...middle(s0, "assets") },
    ]);
    expect(s.selected).toBe("assets");
    expect(s.sheet).toBeNull();
  });

  test("arrow keys walk to neighbours; the first press selects the root", () => {
    const { s } = run([
      { type: "moveSelection", dir: "right" },
      { type: "moveSelection", dir: "down" },
    ]);
    expect(s.selected).not.toBeNull();
    const first = run([{ type: "moveSelection", dir: "right" }]).s;
    expect(first.selected).toBe("");
  });

  test("fitAll shows every card", () => {
    const { s } = run([{ type: "fitAll" }]);
    for (const c of layout.cards) {
      const r = cardRect(c);
      const a = worldToScreen(s.camera, r.x, r.y);
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.y).toBeGreaterThanOrEqual(0);
    }
  });

  test("selectCard with focus fits that folder's subtree", () => {
    const { s } = run([{ type: "selectCard", id: "src", focus: true }]);
    expect(s.focused).toBe("src");
    const r = subtreeRect(index, "src");
    const a = worldToScreen(s.camera, r.x, r.y);
    const b = worldToScreen(s.camera, r.x + r.w, r.y + r.h);
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(b.x).toBeLessThanOrEqual(view.w);
  });

  test("type filter toggles in category order and dims cards without those files", () => {
    const { s } = run([
      { type: "toggleType", category: "docs" },
      { type: "toggleType", category: "ts" },
    ]);
    expect(s.filter).toEqual(["ts", "docs"]);
    expect(dimmedByFilter(index.byId.get("assets")!, s.filter)).toBe(true);
    expect(dimmedByFilter(index.byId.get("docs")!, s.filter)).toBe(false);
    expect(run([{ type: "toggleType", category: "ts" }], s).s.filter).toEqual(["docs"]);
    expect(run([{ type: "clearFilter" }], s).s.filter).toEqual([]);
  });

  test("search, help and legend are effects for the controller", () => {
    const { effects } = run([
      { type: "openSearch" },
      { type: "openHelp" },
      { type: "toggleLegend" },
    ]);
    expect(effects.map((e) => e.type)).toEqual(["openSearch", "openHelp", "toggleLegend"]);
  });
});

describe("describeCard", () => {
  test("plain words, no game wording", () => {
    expect(describeCard(index.byId.get("docs")!)).toBe("docs, 4 files, 0 folders");
    expect(describeCard(index.byId.get("node_modules")!)).toBe("node_modules, collapsed, 1 file");
    expect(describeCard(index.byId.get("")!)).toMatch(/^sample \(repository root\), /);
  });
});

describe("fitting around panels", () => {
  test("fitRect centres in the part the panels leave free", () => {
    const r = { x: 0, y: 0, w: 400, h: 200 };
    const insets = { top: 50, right: 360, bottom: 30, left: 0 };
    const c = fitRect(r, view, 40, insets);
    const a = worldToScreen(c, r.x, r.y);
    const b = worldToScreen(c, r.x + r.w, r.y + r.h);
    expect(a.y).toBeGreaterThanOrEqual(50);
    expect(b.x).toBeLessThanOrEqual(view.w - 360);
    expect(b.y).toBeLessThanOrEqual(view.h - 30);
    expect((a.x + b.x) / 2).toBeCloseTo((view.w - 360) / 2, 5);
  });

  test("zooming to one folder stops at natural size and keeps it clear of the details panel", () => {
    const insets = { top: 50, right: 360, bottom: 30, left: 0 };
    const s = reduce(
      start(),
      { type: "selectCard", id: "docs", focus: true },
      { index, view, insets },
    ).state;
    expect(s.camera.zoom).toBe(1);
    const r = cardRect(index.byId.get("docs")!);
    const right = worldToScreen(s.camera, r.x + r.w, r.y).x;
    expect(right).toBeLessThanOrEqual(view.w - 360);
  });
});
