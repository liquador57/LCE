// The explorer's camera (pure): which part of the world (CSS px at zoom 1) is on screen.
// (x, y) is the world point at the view's top-left corner; zoom is screen px per world unit.

export type Cam = { x: number; y: number; zoom: number };
export type View = { w: number; h: number };
export type Rect = { x: number; y: number; w: number; h: number };

/** A 7,500-card repo is about 30,000 units wide: fitting it in 1,280 px needs about 0.04. */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 2.5;

const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

export function screenToWorld(c: Cam, sx: number, sy: number): { x: number; y: number } {
  return { x: c.x + sx / c.zoom, y: c.y + sy / c.zoom };
}

export function worldToScreen(c: Cam, wx: number, wy: number): { x: number; y: number } {
  return { x: (wx - c.x) * c.zoom, y: (wy - c.y) * c.zoom };
}

/** Moves the content by (dx, dy) screen px (drag right: the content follows the pointer). */
export function panBy(c: Cam, dx: number, dy: number): Cam {
  return { x: c.x - dx / c.zoom, y: c.y - dy / c.zoom, zoom: c.zoom };
}

/** Zooms by `factor` keeping the world point under screen (sx, sy) where it is. */
export function zoomAt(c: Cam, sx: number, sy: number, factor: number): Cam {
  const anchor = screenToWorld(c, sx, sy);
  const zoom = clampZoom(c.zoom * factor);
  return { x: anchor.x - sx / zoom, y: anchor.y - sy / zoom, zoom };
}

/** The camera that shows all of `r` with `margin` screen px around it, centred. */
export function fitRect(r: Rect, view: View, margin = 40): Cam {
  const zoom = clampZoom(
    Math.min((view.w - 2 * margin) / Math.max(r.w, 1), (view.h - 2 * margin) / Math.max(r.h, 1)),
  );
  return { x: r.x + r.w / 2 - view.w / 2 / zoom, y: r.y + r.h / 2 - view.h / 2 / zoom, zoom };
}

/** The world rectangle on screen. */
export function viewRect(c: Cam, view: View): Rect {
  return { x: c.x, y: c.y, w: view.w / c.zoom, h: view.h / c.zoom };
}

/** Moves the camera the least amount that puts `r` fully on screen (if it fits). */
export function reveal(c: Cam, r: Rect, view: View, margin = 24): Cam {
  const v = viewRect(c, view);
  const m = margin / c.zoom;
  let x = c.x;
  let y = c.y;
  if (r.x - m < v.x) x = r.x - m;
  else if (r.x + r.w + m > v.x + v.w) x = r.x + r.w + m - v.w;
  if (r.y - m < v.y) y = r.y - m;
  else if (r.y + r.h + m > v.y + v.h) y = r.y + r.h + m - v.h;
  return { x, y, zoom: c.zoom };
}
