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
    bg: "#14110f",
    fg: "#f0e6d6",
    muted: "#c9bba6",
    accent: "#e0b25a",
    gold: "#f2c866",
    border: "#8c7f6c",
    panelBg: "#181410",
    btnBg: "#2a231d",
    btnFg: "#f0e6d6",
    primaryFg: "#14110f",
    inputBg: "#1f1a16",
    hover: "#3a3025",
    highlight: "#4a3a1a",
    errorBg: "#3a1f1c",
    errorFg: "#ffd2cc",
    errorBorder: "#d9695f",
    focus: "#f2c866",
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
