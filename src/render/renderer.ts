// The renderer: draws a TileGrid (plus entities, labels, the player and fog) onto a <canvas>.
//
// Key ideas, in plain words:
//  - TILES: the map is a grid of 16x16-pixel squares. Painting hundreds of thousands of them
//    every frame would be slow.
//  - CHUNKS: so we paint tiles ONCE into cached pictures, 32x32 tiles each (512x512 px), and
//    every frame just copy (blit) the chunks that are on screen. A chunk is rebuilt only when
//    the scene or the theme changes. Chunks live on an OffscreenCanvas (a canvas that is not on
//    the page), or an ordinary hidden <canvas> if the browser lacks OffscreenCanvas.
//  - devicePixelRatio (DPR): on a sharp (retina) screen one CSS pixel is 2+ real device pixels.
//    The canvas bitmap is therefore (CSS size x DPR) pixels so lines stay crisp; we convert
//    between the two when drawing.
//  - CAMERA: see camera.ts. It turns tile coordinates into screen positions.
//  - DIRTY FLAG: frame() does nothing unless something changed, which saves battery. Whoever
//    changes the camera calls invalidate().

import { Camera, TILE_PX } from "./camera";
import { drawPlayer, GLYPHS, type Ctx2D, type EntityKind } from "./glyphs";
import { THEMES, type Theme } from "./palette";
import { ChunkCache } from "./chunkCache";
import { Tile, type TileGrid } from "./raster";

export type Entity = { kind: EntityKind; x: number; y: number; tier?: 1 | 2 | 3 };
/** Text centered horizontally on world position (x, y), drawn just above y. */
export type Label = { x: number; y: number; text: string };

const CHUNK_TILES = 32;
const CHUNK_PX = CHUNK_TILES * TILE_PX;
const BASE_CACHED_CHUNKS = 96; // ~1 MB each; the cache also grows to fit every visible chunk (see ChunkCache.trim)
const LABEL_MIN_ZOOM = 0.75;

type ChunkCanvas = OffscreenCanvas | HTMLCanvasElement;

function makeChunkCanvas(): ChunkCanvas {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(CHUNK_PX, CHUNK_PX);
  const c = document.createElement("canvas");
  c.width = CHUNK_PX;
  c.height = CHUNK_PX;
  return c;
}

export class Renderer {
  readonly camera = new Camera(1, 1);
  private ctx: CanvasRenderingContext2D;
  private grid: TileGrid = { w: 0, h: 0, cells: new Uint8Array(0), roomAt: new Int32Array(0) };
  private entities: Entity[] = [];
  private labels: Label[] = [];
  private player: { x: number; y: number } | null = null;
  private fog: Uint8Array | null = null;
  private theme: Theme = THEMES.default;
  private chunks = new ChunkCache<ChunkCanvas>(BASE_CACHED_CHUNKS); // null entries = chunk is all void
  private dirty = true;
  private dpr = 1;
  private observer: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  setScene(grid: TileGrid, entities: Entity[], labels: Label[]): void {
    this.grid = grid;
    this.entities = entities;
    this.labels = labels;
    this.chunks.clear();
    this.dirty = true;
  }

  /** Swaps the entities and labels without touching the tile chunks (cheap; used when fog hides or reveals rooms). */
  setOverlays(entities: Entity[], labels: Label[]): void {
    this.entities = entities;
    this.labels = labels;
    this.dirty = true;
  }

  setPlayer(x: number, y: number): void {
    this.player = { x, y };
    this.dirty = true;
  }

  /** One byte per grid cell; 0 = hidden (fogged). `null` turns fog off. */
  setFog(mask: Uint8Array | null): void {
    this.fog = mask;
    this.dirty = true;
  }

  setTheme(t: Theme): void {
    this.theme = t;
    this.chunks.clear(); // tile colors are baked into the chunks
    this.dirty = true;
  }

  /** Call after changing the camera (or anything else the renderer cannot see). */
  invalidate(): void {
    this.dirty = true;
  }

  destroy(): void {
    this.observer.disconnect();
  }

  /** Match the bitmap size to the CSS box times DPR. Setting width/height also clears the canvas. */
  private resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const cssW = this.canvas.clientWidth;
    const cssH = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, Math.round(cssW * this.dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * this.dpr));
    this.camera.resize(Math.max(1, cssW), Math.max(1, cssH));
    this.dirty = true;
  }

  /** Draw one frame if anything changed. Meant to be called from a requestAnimationFrame loop. */
  frame(): void {
    if ((window.devicePixelRatio || 1) !== this.dpr) this.resize(); // e.g. window moved to another monitor
    if (!this.dirty) return;
    this.dirty = false;
    const { ctx, camera, canvas, theme } = this;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = theme.void;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    this.drawChunks();

    // From here on we draw in CSS pixels; the transform scales them up to device pixels.
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    // Fog is opaque (same colour as the void), so it goes under glyphs, labels and the player: nothing of
    // an unexplored room leaks, and explored rooms' labels (on the fogged row above them) stay bright.
    this.drawFog();
    const s = camera.scale;
    for (const e of this.entities) {
      const p = camera.worldToScreen(e.x, e.y);
      if (p.x < -s || p.y < -s || p.x > camera.viewW || p.y > camera.viewH) continue; // off screen
      GLYPHS[e.kind](ctx, theme, p.x, p.y, s, e.tier);
    }
    if (camera.zoom >= LABEL_MIN_ZOOM) this.drawLabels();
    if (this.player) {
      const p = camera.worldToScreen(this.player.x, this.player.y);
      drawPlayer(ctx, theme, p.x, p.y, s);
    }
  }

  private drawChunks(): void {
    const { camera, grid, ctx } = this;
    const tl = camera.screenToWorld(0, 0);
    const br = camera.screenToWorld(camera.viewW, camera.viewH);
    const cx0 = Math.max(0, Math.floor(tl.x / CHUNK_TILES));
    const cy0 = Math.max(0, Math.floor(tl.y / CHUNK_TILES));
    const cx1 = Math.min(Math.ceil(grid.w / CHUNK_TILES) - 1, Math.floor(br.x / CHUNK_TILES));
    const cy1 = Math.min(Math.ceil(grid.h / CHUNK_TILES) - 1, Math.floor(br.y / CHUNK_TILES));
    ctx.imageSmoothingEnabled = false; // keep tile edges hard when a chunk is scaled
    const span = CHUNK_TILES * camera.scale * this.dpr; // chunk size in device pixels
    const visible = new Set<number>();
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        visible.add(cy * 100000 + cx);
        const chunk = this.getChunk(cx, cy);
        if (!chunk) continue;
        // Round both edges (not position + size) so neighbouring chunks meet with no seam or overlap.
        const p = camera.worldToScreen(cx * CHUNK_TILES, cy * CHUNK_TILES);
        const x0 = Math.round(p.x * this.dpr);
        const y0 = Math.round(p.y * this.dpr);
        const x1 = Math.round(p.x * this.dpr + span);
        const y1 = Math.round(p.y * this.dpr + span);
        ctx.drawImage(chunk, x0, y0, x1 - x0, y1 - y0);
      }
    }
    // Trim only after the frame is drawn, so nothing needed this frame is evicted mid-frame.
    this.chunks.trim(visible);
  }

  private getChunk(cx: number, cy: number): ChunkCanvas | null {
    const key = cy * 100000 + cx;
    const cached = this.chunks.get(key);
    if (cached !== undefined) return cached;
    const built = this.buildChunk(cx, cy);
    this.chunks.set(key, built);
    return built;
  }

  /** Paints one 32x32-tile block at 16 px per tile. Returns null if it contains nothing but void. */
  private buildChunk(cx: number, cy: number): ChunkCanvas | null {
    const { grid, theme } = this;
    const x0 = cx * CHUNK_TILES;
    const y0 = cy * CHUNK_TILES;
    const xe = Math.min(grid.w, x0 + CHUNK_TILES);
    const ye = Math.min(grid.h, y0 + CHUNK_TILES);
    let canvas: ChunkCanvas | null = null;
    let c: Ctx2D | null = null;
    for (let y = y0; y < ye; y++) {
      for (let x = x0; x < xe; x++) {
        const t = grid.cells[y * grid.w + x] as Tile;
        if (t === Tile.Void) continue;
        if (!canvas || !c) {
          canvas = makeChunkCanvas();
          const made = canvas.getContext("2d");
          if (!made) throw new Error("Canvas 2D is not available");
          c = made;
        }
        paintTile(c, theme, t, (x - x0) * TILE_PX, (y - y0) * TILE_PX);
      }
    }
    return canvas;
  }

  private drawLabels(): void {
    const { ctx, camera, theme } = this;
    ctx.font = "12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    for (const l of this.labels) {
      const p = camera.worldToScreen(l.x, l.y);
      const w = ctx.measureText(l.text).width + 8;
      if (p.x + w / 2 < 0 || p.x - w / 2 > camera.viewW || p.y < 0 || p.y - 18 > camera.viewH)
        continue;
      ctx.fillStyle = "rgba(0, 0, 0, 0.72)"; // dark backdrop keeps the text readable on any tile
      ctx.fillRect(Math.round(p.x - w / 2), Math.round(p.y - 17), Math.round(w), 16);
      ctx.fillStyle = theme.text;
      ctx.fillText(l.text, Math.round(p.x), Math.round(p.y - 5));
    }
  }

  /** Paints theme.fog over every visible cell whose mask value is 0, merging runs along each row. */
  private drawFog(): void {
    const { ctx, camera, grid, fog } = this;
    if (!fog) return;
    const tl = camera.screenToWorld(0, 0);
    const br = camera.screenToWorld(camera.viewW, camera.viewH);
    const x0 = Math.max(0, Math.floor(tl.x));
    const y0 = Math.max(0, Math.floor(tl.y));
    const x1 = Math.min(grid.w - 1, Math.floor(br.x));
    const y1 = Math.min(grid.h - 1, Math.floor(br.y));
    ctx.fillStyle = this.theme.fog;
    const s = camera.scale;
    for (let y = y0; y <= y1; y++) {
      let runStart = -1;
      for (let x = x0; x <= x1 + 1; x++) {
        const hidden = x <= x1 && fog[y * grid.w + x] === 0;
        if (hidden && runStart < 0) runStart = x;
        if (!hidden && runStart >= 0) {
          const a = camera.worldToScreen(runStart, y);
          const b = camera.worldToScreen(x, y + 1);
          // +1 px overlap hides hairline gaps between rows after rounding.
          ctx.fillRect(
            Math.floor(a.x),
            Math.floor(a.y),
            Math.ceil(b.x - a.x) + 1,
            Math.ceil(s) + 1,
          );
          runStart = -1;
        }
      }
    }
  }
}

/** Paints one tile into a chunk at pixel (px, py). Void is skipped by the caller (chunk stays transparent). */
function paintTile(c: Ctx2D, t: Theme, tile: Tile, px: number, py: number): void {
  const S = TILE_PX;
  switch (tile) {
    case Tile.Floor:
      c.fillStyle = t.floor;
      c.fillRect(px, py, S, S);
      break;
    case Tile.Wall:
      c.fillStyle = t.wall;
      c.fillRect(px, py, S, S);
      break;
    case Tile.Corridor:
      c.fillStyle = t.corridor;
      c.fillRect(px, py, S, S);
      break;
    case Tile.Door:
      c.fillStyle = t.wall;
      c.fillRect(px, py, S, S);
      c.fillStyle = t.door;
      c.fillRect(px + 3, py + 3, S - 6, S - 6);
      break;
    case Tile.Shelf:
      c.fillStyle = t.floor;
      c.fillRect(px, py, S, S);
      c.fillStyle = t.wall;
      c.fillRect(px + 2, py + 2, S - 4, S - 4);
      c.fillStyle = t.accent;
      c.fillRect(px + 2, py + 5, S - 4, 2);
      c.fillRect(px + 2, py + 10, S - 4, 2);
      break;
  }
}
