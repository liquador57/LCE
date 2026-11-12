// Glyphs: small pictures drawn with canvas shapes (no image files). Each function draws one thing
// inside a square box whose top-left corner is (x, y) and whose side is `s`, in whatever
// pixel units the caller's canvas transform uses. Because they are code, they stay sharp at any zoom.

import type { Theme } from "./palette";

export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type EntityKind =
  "boss" | "trap" | "monster" | "chest" | "ghost" | "glow" | "lectern" | "labyrinth" | "exit";

type Glyph = (c: Ctx2D, t: Theme, x: number, y: number, s: number, tier?: 1 | 2 | 3) => void;

const line = (c: Ctx2D, s: number): void => {
  c.lineWidth = Math.max(1, s / 12);
};

// Crowned square; tier 1 (biggest files) is the largest boss.
const boss: Glyph = (c, t, x, y, s, tier = 3) => {
  const side = s * (tier === 1 ? 0.8 : tier === 2 ? 0.66 : 0.52);
  const bx = x + (s - side) / 2;
  const by = y + s * 0.5 - side / 2 + s * 0.08;
  c.fillStyle = t.boss;
  c.fillRect(bx, by, side, side);
  c.fillStyle = t.accent; // crown: three spikes on top of the body
  c.beginPath();
  c.moveTo(bx, by);
  c.lineTo(bx, by - side * 0.3);
  c.lineTo(bx + side * 0.25, by - side * 0.12);
  c.lineTo(bx + side * 0.5, by - side * 0.3);
  c.lineTo(bx + side * 0.75, by - side * 0.12);
  c.lineTo(bx + side, by - side * 0.3);
  c.lineTo(bx + side, by);
  c.fill();
};

// An X.
const trap: Glyph = (c, t, x, y, s) => {
  const m = s * 0.2;
  c.strokeStyle = t.trap;
  c.lineWidth = Math.max(1.5, s / 6);
  c.lineCap = "round";
  c.beginPath();
  c.moveTo(x + m, y + m);
  c.lineTo(x + s - m, y + s - m);
  c.moveTo(x + s - m, y + m);
  c.lineTo(x + m, y + s - m);
  c.stroke();
};

// Rounded blob with two eyes.
const monster: Glyph = (c, t, x, y, s) => {
  c.fillStyle = t.monster;
  c.beginPath();
  c.ellipse(x + s / 2, y + s / 2, s * 0.36, s * 0.32, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = t.void;
  c.fillRect(x + s * 0.34, y + s * 0.4, s * 0.1, s * 0.12);
  c.fillRect(x + s * 0.56, y + s * 0.4, s * 0.1, s * 0.12);
};

// A small box with a lid line.
const chest: Glyph = (c, t, x, y, s) => {
  c.fillStyle = t.chest;
  c.fillRect(x + s * 0.18, y + s * 0.32, s * 0.64, s * 0.46);
  c.strokeStyle = t.void;
  line(c, s);
  c.beginPath();
  c.moveTo(x + s * 0.18, y + s * 0.5);
  c.lineTo(x + s * 0.82, y + s * 0.5);
  c.stroke();
};

// Rounded top, wavy bottom, two eyes.
const ghost: Glyph = (c, t, x, y, s) => {
  c.fillStyle = t.ghost;
  c.beginPath();
  c.arc(x + s / 2, y + s * 0.42, s * 0.3, Math.PI, 0);
  c.lineTo(x + s * 0.8, y + s * 0.82);
  c.quadraticCurveTo(x + s * 0.7, y + s * 0.66, x + s * 0.6, y + s * 0.82);
  c.quadraticCurveTo(x + s * 0.5, y + s * 0.66, x + s * 0.4, y + s * 0.82);
  c.quadraticCurveTo(x + s * 0.3, y + s * 0.66, x + s * 0.2, y + s * 0.82);
  c.fill();
  c.fillStyle = t.void;
  c.fillRect(x + s * 0.38, y + s * 0.36, s * 0.07, s * 0.1);
  c.fillRect(x + s * 0.55, y + s * 0.36, s * 0.07, s * 0.1);
};

// A soft radial dot that fades to transparent.
const glow: Glyph = (c, t, x, y, s) => {
  const g = c.createRadialGradient(x + s / 2, y + s / 2, 0, x + s / 2, y + s / 2, s * 0.5);
  g.addColorStop(0, t.glow);
  g.addColorStop(1, "rgba(255, 255, 255, 0)");
  c.fillStyle = g;
  c.fillRect(x, y, s, s);
};

// A stand with an open book on top.
const lectern: Glyph = (c, t, x, y, s) => {
  c.fillStyle = t.wall;
  c.fillRect(x + s * 0.42, y + s * 0.5, s * 0.16, s * 0.34); // post
  c.fillRect(x + s * 0.28, y + s * 0.8, s * 0.44, s * 0.08); // base
  c.fillStyle = t.text;
  c.fillRect(x + s * 0.22, y + s * 0.3, s * 0.56, s * 0.22); // book
  c.fillStyle = t.accent;
  c.fillRect(x + s * 0.48, y + s * 0.3, s * 0.04, s * 0.22); // spine
};

// Three nested squares, like looking down a maze.
const labyrinth: Glyph = (c, t, x, y, s) => {
  c.strokeStyle = t.accent;
  line(c, s);
  for (const m of [0.12, 0.28, 0.44])
    c.strokeRect(x + s * m, y + s * m, s * (1 - 2 * m), s * (1 - 2 * m));
};

// A chunky arrow pointing down (the way out/up is drawn the same, only the meaning differs).
const exit: Glyph = (c, t, x, y, s) => {
  c.fillStyle = t.accent;
  c.beginPath();
  c.moveTo(x + s * 0.38, y + s * 0.15);
  c.lineTo(x + s * 0.62, y + s * 0.15);
  c.lineTo(x + s * 0.62, y + s * 0.5);
  c.lineTo(x + s * 0.8, y + s * 0.5);
  c.lineTo(x + s * 0.5, y + s * 0.85);
  c.lineTo(x + s * 0.2, y + s * 0.5);
  c.lineTo(x + s * 0.38, y + s * 0.5);
  c.fill();
};

export const GLYPHS: Record<EntityKind, Glyph> = {
  boss,
  trap,
  monster,
  chest,
  ghost,
  glow,
  lectern,
  labyrinth,
  exit,
};

/** The player: a filled circle with an outline so it stands out on any floor. */
export function drawPlayer(c: Ctx2D, t: Theme, x: number, y: number, s: number): void {
  c.beginPath();
  c.arc(x + s / 2, y + s / 2, s * 0.32, 0, Math.PI * 2);
  c.fillStyle = t.accent;
  c.fill();
  c.strokeStyle = t.text;
  c.lineWidth = Math.max(1.5, s / 10);
  c.stroke();
}
