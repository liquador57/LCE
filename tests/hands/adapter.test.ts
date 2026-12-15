import { describe, expect, test } from "vitest";
import { gestureActions, hintFor, type Target } from "../../src/hands/adapter";

const map: Target = { kind: "map", x: 0, y: 0 };
const overMap = (x: number, y: number): Target => ({ kind: "map", x: x - 10, y: y - 50 });
const overControl = (): Target => ({ kind: "control" });
const overNothing = (): Target => ({ kind: "none" });
const toMap = (x: number, y: number) => ({ x: x - 10, y: y - 50 });

describe("gestureActions", () => {
  test("a tap on the map activates at canvas coordinates", () => {
    expect(gestureActions({ type: "tap", x: 110, y: 150 }, overMap, toMap)).toEqual([
      { type: "command", cmd: { type: "activate", x: 100, y: 100 } },
    ]);
  });

  test("a tap on a control clicks it; on nothing it does nothing", () => {
    expect(gestureActions({ type: "tap", x: 5, y: 5 }, overControl, toMap)).toEqual([
      { type: "click", x: 5, y: 5 },
    ]);
    expect(gestureActions({ type: "tap", x: 5, y: 5 }, overNothing, toMap)).toEqual([]);
  });

  test("dragging moves the content with the hand", () => {
    expect(gestureActions({ type: "dragMove", dx: 12, dy: -4 }, () => map, toMap)).toEqual([
      { type: "command", cmd: { type: "panBy", dx: 12, dy: -4 } },
    ]);
  });

  test("zoom happens around the point between the hands, in canvas coordinates", () => {
    expect(
      gestureActions({ type: "zoom", cx: 510, cy: 350, factor: 1.1 }, () => map, toMap),
    ).toEqual([{ type: "command", cmd: { type: "zoomAt", x: 500, y: 300, factor: 1.1 } }]);
  });

  test("open palm goes back", () => {
    expect(gestureActions({ type: "back" }, () => map, toMap)).toEqual([
      { type: "command", cmd: { type: "back" } },
    ]);
  });

  test("the cursor hovers cards on the map and nothing elsewhere", () => {
    const a = gestureActions({ type: "cursor", x: 60, y: 90, mode: "point" }, overMap, toMap);
    expect(a).toEqual([
      { type: "cursor", x: 60, y: 90, mode: "point", progress: 0 },
      { type: "command", cmd: { type: "hover", x: 50, y: 40 } },
    ]);
    const b = gestureActions({ type: "cursor", x: 1, y: 1, mode: "point" }, overControl, toMap);
    expect(b[1]).toEqual({ type: "command", cmd: { type: "unhover" } });
  });

  test("a lost hand hides the cursor", () => {
    expect(gestureActions({ type: "cursorHidden" }, () => map, toMap)[0]).toEqual({
      type: "hideCursor",
    });
  });
});

describe("hintFor", () => {
  test("says what the next gesture does, in plain words", () => {
    expect(hintFor({ mode: "point", overCard: true, overControl: false })).toMatch(
      /Pinch to select/,
    );
    expect(hintFor({ mode: "point", overCard: false, overControl: true })).toBe("Pinch to press");
    expect(hintFor({ mode: "hidden", overCard: false, overControl: false })).toMatch(
      /Raise your hand/,
    );
    expect(hintFor({ mode: "palmHold", overCard: false, overControl: false })).toMatch(/go back/);
  });
});
