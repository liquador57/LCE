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

/** Screen px covered by panels on each side of the map (the top bar, the details panel...). */
export type Insets = { top: number; right: number; bottom: number; left: number };
export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The camera that shows all of `r` with `margin` screen px around it, centred in the part of the view
 * the panels leave free, and never zoomed in past `maxZoom`.
 */
export function fitRect(
  r: Rect,
  view: View,
  margin = 40,
  insets: Insets = NO_INSETS,
  maxZoom = MAX_ZOOM,
): Cam {
  const w = Math.max(view.w - insets.left - insets.right, 1);
  const h = Math.max(view.h - insets.top - insets.bottom, 1);
  const zoom = Math.min(
    maxZoom,
    clampZoom(Math.min((w - 2 * margin) / Math.max(r.w, 1), (h - 2 * margin) / Math.max(r.h, 1))),
  );
  return {
    x: r.x + r.w / 2 - (insets.left + w / 2) / zoom,
    y: r.y + r.h / 2 - (insets.top + h / 2) / zoom,
    zoom,
  };
}

/** The world rectangle on screen. */
export function viewRect(c: Cam, view: View): Rect {
  return { x: c.x, y: c.y, w: view.w / c.zoom, h: view.h / c.zoom };
}

/** Moves the camera the least amount that puts `r` fully on screen (if it fits). */
export function reveal(c: Cam, r: Rect, view: View, margin = 24, insets: Insets = NO_INSETS): Cam {
  const full = viewRect(c, view);
  // The visible part: the view minus what the panels cover.
  const v = {
    x: full.x + insets.left / c.zoom,
    y: full.y + insets.top / c.zoom,
    w: full.w - (insets.left + insets.right) / c.zoom,
    h: full.h - (insets.top + insets.bottom) / c.zoom,
  };
  const m = margin / c.zoom;
  let x = c.x;
  let y = c.y;
  if (r.x - m < v.x) x += r.x - m - v.x;
  else if (r.x + r.w + m > v.x + v.w) x += r.x + r.w + m - (v.x + v.w);
  if (r.y - m < v.y) y += r.y - m - v.y;
  else if (r.y + r.h + m > v.y + v.h) y += r.y + r.h + m - (v.y + v.h);
  return { x, y, zoom: c.zoom };
}
