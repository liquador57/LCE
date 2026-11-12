// The camera: the math that maps WORLD coordinates (tiles) to SCREEN coordinates (CSS pixels).
//
// Think of the world as a big map on a table and the camera as a window looking at it.
//  - (x, y) is the world point at the window's top-left corner.
//  - zoom scales the map: zoom 1 shows each tile as 16 screen pixels, zoom 2 as 32, and so on.
// Pure math, no DOM, so it is unit tested.

/** Screen pixels per tile at zoom 1. The renderer also draws its chunks at this size. */
export const TILE_PX = 16;
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 4;

export type Point = { x: number; y: number };

export class Camera {
  x = 0;
  y = 0;
  zoom = 1;

  constructor(
    public viewW: number,
    public viewH: number,
  ) {}

  /** Screen pixels per world tile right now. */
  get scale(): number {
    return TILE_PX * this.zoom;
  }

  worldToScreen(wx: number, wy: number): Point {
    return { x: (wx - this.x) * this.scale, y: (wy - this.y) * this.scale };
  }

  screenToWorld(sx: number, sy: number): Point {
    return { x: sx / this.scale + this.x, y: sy / this.scale + this.y };
  }

  /** Zooms by `factor` while the world point under screen position (sx, sy) stays under it. */
  zoomAt(sx: number, sy: number, factor: number): void {
    const anchor = this.screenToWorld(sx, sy); // remember what is under the cursor...
    this.zoom *= factor;
    this.clampZoom();
    // ...then move the window so that same world point is under the cursor again.
    this.x = anchor.x - sx / this.scale;
    this.y = anchor.y - sy / this.scale;
  }

  clampZoom(min = MIN_ZOOM, max = MAX_ZOOM): void {
    this.zoom = Math.max(min, Math.min(max, this.zoom));
  }

  /** Moves the window so world point (wx, wy) is in the middle of the view. */
  centerOn(wx: number, wy: number): void {
    this.x = wx - this.viewW / 2 / this.scale;
    this.y = wy - this.viewH / 2 / this.scale;
  }

  /** Changes the view size, keeping the same world point in the middle. */
  resize(viewW: number, viewH: number): void {
    const c = this.screenToWorld(this.viewW / 2, this.viewH / 2);
    this.viewW = viewW;
    this.viewH = viewH;
    this.centerOn(c.x, c.y);
  }

  /** Pans by a screen-pixel delta (dragging the map). */
  panBy(dxScreen: number, dyScreen: number): void {
    this.x -= dxScreen / this.scale;
    this.y -= dyScreen / this.scale;
  }
}
