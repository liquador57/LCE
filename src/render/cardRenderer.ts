// Paints the folder cards and their lines on a <canvas> (spec-explorer.md sections 8, 9 and 10.1).
// It draws what cardDraw.ts lists, in world units scaled by the camera; text uses the system UI font
// (the CSP forbids web fonts). Canvas 2D: a few hundred visible cards at most, so no caching is needed.

import { formatSize } from "../core/format";
import { cardRect } from "../layout/hit";
import type { Card } from "../layout/types";
import type { Cam, View } from "../view/camera";
import type { DrawItem } from "./cardDraw";
import { CARD_THEMES, type CardTheme } from "./palette";
import { CATEGORY_TAG } from "../ui/explorerText";

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const MONO = 'ui-monospace, "Cascadia Mono", Consolas, monospace';
const PAD = 12;
const RADIUS = 8;

/** Cuts `text` to fit `max` px, with "…" at the end (or at the start for paths). */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number, fromStart = false): string {
  if (ctx.measureText(text).width <= max) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const t = fromStart ? `…${text.slice(text.length - mid)}` : `${text.slice(0, mid)}…`;
    if (ctx.measureText(t).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return fromStart ? `…${text.slice(text.length - lo)}` : `${text.slice(0, lo)}…`;
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export class CardRenderer {
  private ctx: CanvasRenderingContext2D;
  private theme: CardTheme = CARD_THEMES.default;
  private dpr = 1;
  private observer: ResizeObserver;
  /** Called with the canvas's CSS size whenever it changes. */
  onResize: ((v: View) => void) | null = null;
  view: View = { w: 1, h: 1 };
  repoName = "";

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D is not available");
    this.ctx = ctx;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.resize();
  }

  setTheme(t: CardTheme): void {
    this.theme = t;
  }

  destroy(): void {
    this.observer.disconnect();
  }

  private resize(): void {
    this.dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, this.canvas.clientWidth);
    const h = Math.max(1, this.canvas.clientHeight);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.view = { w, h };
    this.onResize?.(this.view);
  }

  /** Paints one frame. */
  draw(items: readonly DrawItem[], cam: Cam): void {
    if ((window.devicePixelRatio || 1) !== this.dpr) this.resize();
    const { ctx, theme } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = theme.page;
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const k = this.dpr * cam.zoom;
    ctx.setTransform(k, 0, 0, k, -cam.x * k, -cam.y * k);
    const px = 1 / cam.zoom; // one screen pixel in world units

    ctx.lineJoin = "miter";
    ctx.lineCap = "square";
    for (const it of items) {
      if (it.kind === "edge") {
        ctx.strokeStyle = it.accent ? theme.accent : theme.edge;
        ctx.lineWidth = (it.accent ? 2.5 : 1.5) * px;
        ctx.beginPath();
        it.edge.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
        ctx.stroke();
      } else {
        ctx.globalAlpha = it.dim ? 0.25 : 1;
        this.drawCard(it.card, it.lod, it.selected, it.hovered, px);
        ctx.globalAlpha = 1;
      }
    }
  }

  private drawCard(c: Card, lod: number, selected: boolean, hovered: boolean, px: number): void {
    const { ctx, theme } = this;
    const r = cardRect(c);
    const main = c.stats.byCategory[0]?.[0];
    if (lod >= 2) {
      // A block in the main type's colour (or the card colour for folders with no files of their own).
      ctx.fillStyle = main ? theme.categories[main] : theme.card;
      ctx.fillRect(r.x, r.y, r.w, r.h);
      if (lod === 2 || selected) {
        ctx.strokeStyle = selected || hovered ? theme.accent : theme.cardBorder;
        ctx.lineWidth = (selected ? 3 : 1) * px;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
      }
      return;
    }
    roundRect(ctx, r.x, r.y, r.w, r.h, RADIUS);
    ctx.fillStyle = theme.card;
    ctx.fill();
    ctx.strokeStyle = selected || hovered ? theme.accent : theme.cardBorder;
    ctx.lineWidth = (selected ? 3 : hovered ? 2 : 1) * px;
    ctx.stroke();
    if (c.collapsed) {
      // Collapsed folders get a dashed inner outline: they are closed boxes.
      ctx.setLineDash([6, 4]);
      roundRect(ctx, r.x + 4, r.y + 4, r.w - 8, r.h - 8, RADIUS - 2);
      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1 * px;
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const inner = r.w - 2 * PAD;
    const title = c.parent === null ? this.repoName || c.label : c.label;
    ctx.fillStyle = theme.text;
    ctx.textBaseline = "alphabetic";
    ctx.font = `600 17px ${SANS}`;
    const sub = c.stats.subfolders;
    const subText = sub > 0 ? `▸ ${sub}` : "";
    ctx.font = `600 13px ${SANS}`;
    const subW = subText ? ctx.measureText(subText).width + 8 : 0;
    if (subText) {
      ctx.fillStyle = theme.muted;
      ctx.fillText(subText, r.x + r.w - PAD - subW + 8, r.y + 26);
    }
    ctx.font = `600 17px ${SANS}`;
    ctx.fillStyle = theme.text;
    ctx.fillText(fit(ctx, title, inner - subW), r.x + PAD, r.y + 26);

    const barY = lod === 0 ? r.y + 84 : r.y + 44;
    if (lod === 0) {
      ctx.font = `12px ${MONO}`;
      ctx.fillStyle = theme.muted;
      const path = c.parent === null ? "(repository root)" : c.path;
      ctx.fillText(fit(ctx, path, inner, true), r.x + PAD, r.y + 46);
      ctx.font = `12px ${SANS}`;
      ctx.fillStyle = theme.text;
      const s = c.stats;
      const counts = c.collapsed
        ? `collapsed · ${s.totalFiles.toLocaleString("en-US")} files · ${formatSize(s.totalBytes)}`
        : `${s.directFiles.toLocaleString("en-US")} files · ${s.totalFiles.toLocaleString("en-US")} in subtree · ${formatSize(s.totalBytes)}`;
      ctx.fillText(fit(ctx, counts, inner), r.x + PAD, r.y + 66);
    }

    // The breakdown bar of the folder's own files, then the tags that name its colours.
    const total = c.stats.directFiles;
    const barH = 12;
    if (total > 0) {
      let x = r.x + PAD;
      for (const [cat, n] of c.stats.byCategory) {
        const w = (inner * n) / total;
        ctx.fillStyle = theme.categories[cat];
        ctx.fillRect(x, barY, Math.max(w - 1, 1), barH);
        x += w;
      }
    } else if (!c.collapsed && lod === 0) {
      ctx.font = `12px ${SANS}`;
      ctx.fillStyle = theme.muted;
      ctx.fillText("No files of its own", r.x + PAD, barY + 10);
    }
    if (lod === 0 && total > 0) {
      ctx.font = `600 11px ${SANS}`;
      let x = r.x + PAD;
      const y = r.y + 104;
      const shown = c.stats.byCategory.slice(0, 3);
      for (const [cat, n] of shown) {
        const tag = CATEGORY_TAG[cat];
        const tw = ctx.measureText(tag).width + 10;
        roundRect(ctx, x, y, tw, 18, 4);
        ctx.fillStyle = theme.categories[cat];
        ctx.fill();
        ctx.fillStyle = theme.ink;
        ctx.fillText(tag, x + 5, y + 13);
        ctx.fillStyle = theme.text;
        ctx.font = `12px ${SANS}`;
        const count = String(n);
        ctx.fillText(count, x + tw + 4, y + 13);
        x += tw + ctx.measureText(count).width + 12;
        ctx.font = `600 11px ${SANS}`;
      }
      const more = c.stats.byCategory.length - shown.length;
      if (more > 0) {
        ctx.font = `12px ${SANS}`;
        ctx.fillStyle = theme.muted;
        ctx.fillText(`+${more} more`, x, y + 13);
      }
    }
  }
}
