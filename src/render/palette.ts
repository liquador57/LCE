import type { FileCategory } from "../model/fileType";

// Colors. A Theme is a bag of CSS color strings the renderer and glyphs read from, so switching
// theme never means touching drawing code. Text colors are chosen to keep a contrast ratio of
// at least 4.5:1 on both the floor and the void in each theme.

export type Theme = {
  void: string;
  floor: string;
  wall: string;
  door: string;
  corridor: string;
  text: string;
  accent: string;
  boss: string;
  trap: string;
  monster: string;
  chest: string;
  ghost: string;
  glow: string;
  fog: string;
};

export const THEMES: { default: Theme; highContrast: Theme } = {
  default: {
    void: "#0b0c10",
    floor: "#262b36",
    wall: "#5b6578",
    door: "#e0a030",
    corridor: "#323847",
    text: "#f3eee2",
    accent: "#e0a030",
    boss: "#d94f4f",
    trap: "#e0662e",
    monster: "#7bbf5a",
    chest: "#d9a441",
    ghost: "#b9c4e8",
    glow: "#ffe28a",
    fog: "#0b0c10",
  },
  highContrast: {
    void: "#000000",
    floor: "#4d4d4d",
    wall: "#ffffff",
    door: "#ffe600",
    corridor: "#6e6e6e",
    text: "#ffffff",
    accent: "#ffe600",
    boss: "#ff3b3b",
    trap: "#ff9500",
    monster: "#00e676",
    chest: "#ffd000",
    ghost: "#cfe8ff",
    glow: "#ffff99",
    fog: "#000000",
  },
};

// ---- page colours (everything that is not drawn on the canvas) ----------------------------------
// styles.css reads these through CSS variables. The :root block there holds the default values (so the
// page looks right before any script runs) and theme.ts sets the variables from here when the theme
// changes. tests/render/palette.test.ts checks the contrast of these exact values and that the CSS
// defaults still equal UI_COLORS.default, so a colour can only be changed in one place.

export type UiColors = {
  /** Page background. */
  bg: string;
  /** Normal text. */
  fg: string;
  /** Secondary text (hints, labels). */
  muted: string;
  /** Primary-button background, progress text. */
  accent: string;
  /** Headings, links and active crumbs on the panels. */
  gold: string;
  /** Borders of panels, inputs and buttons. */
  border: string;
  /** Panels and the top bar (opaque, so contrast does not depend on what the map shows behind). */
  panelBg: string;
  btnBg: string;
  btnFg: string;
  /** Text on a primary (accent) button. */
  primaryFg: string;
  inputBg: string;
  /** Hovered or selected list row. */
  hover: string;
  /** The code line a chest or trap points at. */
  highlight: string;
  errorBg: string;
  errorFg: string;
  errorBorder: string;
  /** Keyboard focus ring. */
  focus: string;
};

export const UI_COLORS: { default: UiColors; highContrast: UiColors } = {
  default: {
    bg: "#0f1115",
    fg: "#eef0f4",
    muted: "#aab2c0",
    accent: "#7fb6ff",
    gold: "#9cc8ff",
    border: "#6b7486",
    panelBg: "#14171d",
    btnBg: "#1f242d",
    btnFg: "#eef0f4",
    primaryFg: "#0f1115",
    inputBg: "#181c23",
    hover: "#2a3140",
    highlight: "#2b3a55",
    errorBg: "#3a1f1c",
    errorFg: "#ffd2cc",
    errorBorder: "#d9695f",
    focus: "#ffd166",
  },
  highContrast: {
    bg: "#000000",
    fg: "#ffffff",
    muted: "#e6e6e6",
    accent: "#ffe600",
    gold: "#ffe600",
    border: "#ffffff",
    panelBg: "#000000",
    btnBg: "#000000",
    btnFg: "#ffffff",
    primaryFg: "#000000",
    inputBg: "#000000",
    hover: "#333333",
    highlight: "#4d4d00",
    errorBg: "#000000",
    errorFg: "#ffb3b3",
    errorBorder: "#ff6b6b",
    focus: "#00e5ff",
  },
};

// ---- the explorer's cards and file types (spec-explorer.md section 9.2) ----------------------------
// tests/render/palette.test.ts checks every pair that has to be readable or visible.

export type CardTheme = {
  /** Behind the cards. */
  page: string;
  card: string;
  /** Card outlines (they carry the card's edge: the card fill is close to the page). */
  cardBorder: string;
  /** Lines between folders. */
  edge: string;
  text: string;
  muted: string;
  /** Selection, hover and the highlighted family of edges. */
  accent: string;
  /** Text on a coloured category pill. */
  ink: string;
  categories: Record<FileCategory, string>;
};

export const CARD_THEMES: { default: CardTheme; highContrast: CardTheme } = {
  default: {
    page: "#0f1115",
    card: "#1a1e26",
    cardBorder: "#6b7486",
    edge: "#828ba0",
    text: "#eef0f4",
    muted: "#aab2c0",
    accent: "#ffd166",
    ink: "#0f1115",
    categories: {
      ts: "#5aa9ff",
      js: "#f5d547",
      style: "#c39bff",
      markup: "#ff9354",
      data: "#d9b38c",
      docs: "#a9b8cc",
      media: "#ff7ab6",
      config: "#3dd6c6",
      test: "#7ddc5a",
      code: "#ff7070",
      other: "#8f99aa",
    },
  },
  highContrast: {
    page: "#000000",
    card: "#000000",
    cardBorder: "#ffffff",
    edge: "#ffffff",
    text: "#ffffff",
    muted: "#e6e6e6",
    accent: "#00e5ff",
    ink: "#000000",
    categories: {
      ts: "#66b3ff",
      js: "#ffe600",
      style: "#d6b3ff",
      markup: "#ff9f5a",
      data: "#e6c49f",
      docs: "#cfd8e3",
      media: "#ff8cc6",
      config: "#40f0dc",
      test: "#8cf060",
      code: "#ff8080",
      other: "#b3b3b3",
    },
  },
};

/** The CSS variable each UiColors field feeds (used in styles.css as var(--lce-...)). */
export function uiCssVars(c: UiColors): Record<string, string> {
  return {
    "--lce-bg": c.bg,
    "--lce-fg": c.fg,
    "--lce-muted": c.muted,
    "--lce-accent": c.accent,
    "--lce-gold": c.gold,
    "--lce-border": c.border,
    "--lce-panel-bg": c.panelBg,
    "--lce-btn-bg": c.btnBg,
    "--lce-btn-fg": c.btnFg,
    "--lce-primary-fg": c.primaryFg,
    "--lce-input-bg": c.inputBg,
    "--lce-hover": c.hover,
    "--lce-highlight": c.highlight,
    "--lce-error-bg": c.errorBg,
    "--lce-error-fg": c.errorFg,
    "--lce-error-border": c.errorBorder,
    "--lce-focus": c.focus,
  };
}
