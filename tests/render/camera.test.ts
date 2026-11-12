import { describe, expect, it } from "vitest";
import { Camera } from "../../src/render/camera";

describe("Camera", () => {
  it.each([0.5, 1, 3])("round-trips world and screen at zoom %s", (zoom) => {
    const cam = new Camera(800, 600);
    cam.x = 12.5;
    cam.y = -3;
    cam.zoom = zoom;
    const s = cam.worldToScreen(40, 17);
    const w = cam.screenToWorld(s.x, s.y);
    expect(w.x).toBeCloseTo(40, 9);
    expect(w.y).toBeCloseTo(17, 9);
  });

  it("uses 16 px per tile at zoom 1", () => {
    const cam = new Camera(800, 600);
    cam.x = 2;
    cam.y = 3;
    expect(cam.worldToScreen(3, 4)).toEqual({ x: 16, y: 16 });
  });

  it("zoomAt keeps the world point under the cursor fixed", () => {
    const cam = new Camera(800, 600);
    cam.x = 5;
    cam.y = 7;
    const before = cam.screenToWorld(300, 200);
    cam.zoomAt(300, 200, 1.7);
    expect(cam.zoom).toBeCloseTo(1.7, 9);
    const after = cam.screenToWorld(300, 200);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it("clamps zoom to [0.25, 4] and still keeps the point fixed", () => {
    const cam = new Camera(800, 600);
    const before = cam.screenToWorld(100, 100);
    cam.zoomAt(100, 100, 1000);
    expect(cam.zoom).toBe(4);
    cam.zoomAt(100, 100, 1e-6);
    expect(cam.zoom).toBe(0.25);
    const after = cam.screenToWorld(100, 100);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  it("centerOn puts the world point at the middle of the view; resize keeps the center", () => {
    const cam = new Camera(800, 600);
    cam.zoom = 2;
    cam.centerOn(10, 20);
    expect(cam.worldToScreen(10, 20)).toEqual({ x: 400, y: 300 });
    cam.resize(400, 200);
    expect(cam.worldToScreen(10, 20)).toEqual({ x: 200, y: 100 });
  });
});
