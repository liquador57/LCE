import { describe, expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { CELL } from "../../src/layout/grid";
import { indexCards } from "../../src/layout/hit";
import { drawList, lodFor } from "../../src/render/cardDraw";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";

const layout = buildLayout(normalize(fixtureEntries(), { kind: "local", name: "s" }), "s");
const ix = indexCards(layout.cards);
const view = { w: 1280, h: 720 };
const none = { selected: null, hovered: null, filter: [] };

describe("lodFor", () => {
  test("thresholds from spec section 10.1", () => {
    expect(lodFor(136)).toBe(0);
    expect(lodFor(110)).toBe(0);
    expect(lodFor(109)).toBe(1);
    expect(lodFor(48)).toBe(1);
    expect(lodFor(47)).toBe(2);
    expect(lodFor(16)).toBe(2);
    expect(lodFor(15)).toBe(3);
  });
});

describe("drawList", () => {
  test("only cards in view; edges before cards", () => {
    const items = drawList(layout, ix, { x: -40, y: -40, zoom: 1 }, view, none);
    const kinds = items.map((i) => i.kind);
    expect(kinds.lastIndexOf("edge")).toBeLessThan(kinds.indexOf("card"));
    const ids = items.flatMap((i) => (i.kind === "card" ? [i.card.id] : []));
    expect(ids).toContain("");
    expect(ids.length).toBeLessThan(layout.cards.length);
    expect(items.every((i) => i.kind !== "card" || i.lod === 0)).toBe(true);
  });

  test("zoomed far out: dots and no edges", () => {
    const zoom = 10 / CELL.cardH;
    const items = drawList(layout, ix, { x: 0, y: 0, zoom }, view, none);
    expect(items.some((i) => i.kind === "edge")).toBe(false);
    expect(items.every((i) => i.kind === "card" && i.lod === 3)).toBe(true);
  });

  test("the selected card's edges are highlighted and drawn last among edges", () => {
    const items = drawList(layout, ix, { x: -40, y: -40, zoom: 0.5 }, view, {
      ...none,
      selected: "src",
    });
    const edges = items.filter((i) => i.kind === "edge");
    const hot = edges.filter((e) => e.kind === "edge" && e.accent);
    expect(hot.length).toBeGreaterThan(1); // to its parent and to its children
    expect(edges.slice(-hot.length)).toEqual(hot);
    const src = items.find((i) => i.kind === "card" && i.card.id === "src");
    expect(src && src.kind === "card" && src.selected).toBe(true);
  });

  test("a type filter dims cards without those files", () => {
    const items = drawList(layout, ix, { x: -40, y: -40, zoom: 0.5 }, view, {
      ...none,
      filter: ["docs"],
    });
    const dim = (id: string) =>
      items.find((i) => i.kind === "card" && i.card.id === id) as { dim: boolean };
    expect(dim("docs").dim).toBe(false);
    expect(dim("assets").dim).toBe(true);
  });
});
