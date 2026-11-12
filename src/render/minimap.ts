// The minimap: the whole current level shrunk into a small canvas, with the player and the part
// of the map the main view shows. The tile colouring and the layout maths are pure functions
// (unit tested); drawMinimap only pushes the pixels onto a canvas.

import { THEMES } from "./palette";
import { Tile, type TileGrid } from "./raster";

/** Most pixels one tile may take on the minimap (tiny levels are magnified up to this). */
const MAX_SCALE = 3;

export type MinimapLayout = {
  /** Minimap pixels per tile. Whole numbers from 1 to 3, or a fraction below 1 for huge levels. */
  scale: number;
  /** Where the map's top-left corner sits inside the minimap canvas (centers the map). */
  ox: number;
  oy: number;
};

/** Picks the scale that fits a w x h tile level into a `size` x `size` canvas. */
export function minimapLayout(w: number, h: number, size: number): MinimapLayout {
  if (w <= 0 || h <= 0) return { scale: 1, ox: 0, oy: 0 };
  const fit = Math.min(size / w, size / h);
  // At 1 px per tile or more, use whole pixels so tiles stay crisp; below that, a fraction.
  const scale = fit >= 1 ? Math.min(MAX_SCALE, Math.floor(fit)) : fit;
  return {
    scale,
    ox: Math.floor((size - w * scale) / 2),
    oy: Math.floor((size - h * scale) / 2),
  };
}

/** The tile under minimap pixel (px, py), or null when that pixel is outside the map. */
export function minimapTileAt(
  layout: MinimapLayout,
  gridW: number,
  gridH: number,
  px: number,
  py: number,
): { x: number; y: number } | null {
  const x = Math.floor((px - layout.ox) / layout.scale);
  const y = Math.floor((py - layout.oy) / layout.scale);
  return x < 0 || y < 0 || x >= gridW || y >= gridH ? null : { x, y };
}

/** [r, g, b] per tile type, from the default theme; Void is not listed (it stays transparent). */
function tileColors(): Map<Tile, [number, number, number]> {
  const t = THEMES.default;
  const rgb = (hex: string): [number, number, number] => [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
  return new Map<Tile, [number, number, number]>([
    [Tile.Floor, rgb(t.floor)],
    [Tile.Wall, rgb(t.wall)],
    [Tile.Door, rgb(t.door)],
    [Tile.Corridor, rgb(t.corridor)],
    [Tile.Shelf, rgb(t.wall)],
  ]);
}

/**
 * RGBA bytes (size x size) for the minimap: every minimap pixel looks up the tile under it
 * (nearest-neighbour), so the cost is size*size no matter how big the level is.
 * Cells with `fog[i] === 0` are left transparent (the fog task fills the mask in later).
 */
export function minimapPixels(
  grid: TileGrid,
  layout: MinimapLayout,
  size: number,
  fog?: Uint8Array | null,
): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(size * size * 4)); // own ArrayBuffer: ImageData rejects shared ones
  const colors = tileColors();
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const t = minimapTileAt(layout, grid.w, grid.h, px, py);
      if (!t) continue;
      const i = t.y * grid.w + t.x;
      if (fog && fog[i] === 0) continue;
      const c = colors.get(grid.cells[i] as Tile);
      if (!c) continue; // void
      const o = (py * size + px) * 4;
      out[o] = c[0];
      out[o + 1] = c[1];
      out[o + 2] = c[2];
      out[o + 3] = 255;
    }
  }
  return out;
}

/** The part of the level the main view currently shows, in tile units. */
export type MinimapView = { x: number; y: number; w: number; h: number };

/**
 * Paints the minimap onto `ctx` (a square canvas). `fogMask` is accepted now and used once fog exists.
 * `view`, if given, is outlined so you can see where the main camera is looking.
 */
export function drawMinimap(
  ctx: CanvasRenderingContext2D,
  grid: TileGrid,
  player: { x: number; y: number },
  fogMask?: Uint8Array | null,
  view?: MinimapView,
): MinimapLayout {
  const size = ctx.canvas.width;
  const layout = minimapLayout(grid.w, grid.h, size);
  ctx.putImageData(new ImageData(minimapPixels(grid, layout, size, fogMask), size, size), 0, 0);
  // putImageData replaces what was there (transparent pixels included), so lay the void
  // backdrop UNDER the tiles afterwards ("destination-over" paints behind existing pixels).
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = THEMES.default.void;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "source-over";

  if (view) {
    ctx.strokeStyle = THEMES.default.text;
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.round(layout.ox + view.x * layout.scale) + 0.5,
      Math.round(layout.oy + view.y * layout.scale) + 0.5,
      Math.max(2, Math.round(view.w * layout.scale)),
      Math.max(2, Math.round(view.h * layout.scale)),
    );
  }
  // The player: a dot that stays visible even when a tile is only a fraction of a pixel.
  const cx = layout.ox + (player.x + 0.5) * layout.scale;
  const cy = layout.oy + (player.y + 0.5) * layout.scale;
  ctx.fillStyle = THEMES.default.accent;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(2.5, layout.scale * 1.5), 0, Math.PI * 2);
  ctx.fill();
  return layout;
}
