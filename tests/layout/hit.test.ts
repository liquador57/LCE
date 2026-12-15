import { describe, expect, test } from "vitest";
import { buildLayout } from "../../src/layout/build";
import { CELL, CELL_H, CELL_W } from "../../src/layout/grid";
import { cardAt, cardRect, indexCards, neighbour, visibleCards } from "../../src/layout/hit";
import { normalize } from "../../src/scanner/normalize";
import { fixtureEntries } from "../helpers/fixture";
import { makeSyntheticTree } from "../helpers/synthTree";

const layout = buildLayout(normalize(fixtureEntries(), { kind: "local", name: "s" }), "s");
const ix = indexCards(layout.cards);
const card = (id: string) => ix.byId.get(id)!;

describe("cardAt", () => {
  test("a point inside a card hits it", () => {
    const r = cardRect(card("docs"));
    expect(cardAt(ix, r.x + 10, r.y + 10, 0)?.id).toBe("docs");
  });

  test("a point in the gutter hits the nearest card only with enough slop", () => {
    const r = cardRect(card("docs"));
    const x = r.x + r.w + 10; // 10 units right of the card, in the gap
    expect(cardAt(ix, x, r.y + 20, 0)).toBeNull();
    expect(cardAt(ix, x, r.y + 20, 24)?.id).toBe("docs");
  });

  test("empty space hits nothing", () => {
    expect(cardAt(ix, -500, -500, 24)).toBeNull();
  });
});

describe("visibleCards", () => {
  test("exactly the cards intersecting the view, without scanning them all", () => {
    const big = buildLayout(makeSyntheticTree(5_000, "vis"), "r");
    const bix = indexCards(big.cards);
    const view = { x: 3 * CELL_W + 17, y: 5 * CELL_H - 9, w: 1280, h: 720 };
    const visited = { n: 0 };
    const got = visibleCards(bix, view, visited)
      .map((c) => c.id)
      .sort();
    const brute = big.cards
      .filter((c) => {
        const r = cardRect(c);
        return (
          r.x < view.x + view.w && r.x + r.w > view.x && r.y < view.y + view.h && r.y + r.h > view.y
        );
      })
      .map((c) => c.id)
      .sort();
    expect(got).toEqual(brute);
    expect(visited.n).toBeLessThan(big.cards.length / 4);
  });

  test("zoomed far out it looks at each card once", () => {
    const visited = { n: 0 };
    const all = visibleCards(ix, { x: -1e6, y: -1e6, w: 2e6, h: 2e6 }, visited);
    expect(all).toHaveLength(layout.cards.length);
    expect(visited.n).toBe(layout.cards.length);
  });
});

describe("neighbour", () => {
  test("right of assets is docs; left of assets has nothing on its row but finds the root area", () => {
    expect(neighbour(ix, card("assets"), "right")?.id).toBe("docs");
    expect(neighbour(ix, card("docs"), "left")?.id).toBe("assets");
  });

  test("down from assets is src (same column)", () => {
    expect(neighbour(ix, card("assets"), "down")?.id).toBe("src");
  });

  test("nothing further right of the rightmost card", () => {
    const rightmost = layout.cards.reduce((a, b) => (b.col > a.col ? b : a));
    expect(neighbour(ix, rightmost, "right")).toBeNull();
  });

  test("CELL sizes leave room for a hand cursor between cards", () => {
    expect(CELL.gapX).toBeGreaterThanOrEqual(24);
    expect(CELL.gapY).toBeGreaterThanOrEqual(24);
  });
});
