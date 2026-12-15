import { expect, test } from "vitest";
import { twoPointZoom } from "../../src/input/twoPointZoom";

test("points moving apart to twice the distance zoom by 2 around their midpoint", () => {
  const r = twoPointZoom(
    { x: 90, y: 100 },
    { x: 110, y: 100 },
    { x: 80, y: 100 },
    { x: 120, y: 100 },
  );
  expect(r).toEqual({ factor: 2, cx: 100, cy: 100, dx: 0, dy: 0 });
});

test("moving both points together pans by the midpoint's motion", () => {
  const r = twoPointZoom({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 7 }, { x: 15, y: 7 });
  expect(r.factor).toBe(1);
  expect([r.dx, r.dy]).toEqual([5, 7]);
});

test("points on top of each other do not divide by zero", () => {
  const p = { x: 3, y: 3 };
  expect(twoPointZoom(p, p, p, { x: 9, y: 3 }).factor).toBe(1);
  expect(twoPointZoom({ x: 0, y: 0 }, { x: 4, y: 0 }, p, p).factor).toBe(1);
});
