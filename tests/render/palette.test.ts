import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { CATEGORY_ORDER } from "../../src/model/fileType";
import { CARD_THEMES, THEMES, UI_COLORS, uiCssVars } from "../../src/render/palette";

// WCAG 2.x relative luminance and contrast ratio, written out so the test does not trust the code it checks.
function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [m[1], m[2], m[3]].map((h) => channel(parseInt(h as string, 16)));
  return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi as number) + 0.05) / ((lo as number) + 0.05);
}

const NAMES = [
  ["default", THEMES.default, UI_COLORS.default],
  ["highContrast", THEMES.highContrast, UI_COLORS.highContrast],
] as const;

describe.each(NAMES)("contrast in the %s theme", (_name, theme, ui) => {
  test("map text is readable on the floor and on the void", () => {
    expect(contrast(theme.text, theme.floor)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(theme.text, theme.void)).toBeGreaterThanOrEqual(4.5);
  });

  test("page and panel text is readable on the panel, page and input backgrounds", () => {
    for (const bg of [ui.panelBg, ui.bg, ui.inputBg]) {
      expect(contrast(ui.fg, bg)).toBeGreaterThanOrEqual(4.5);
    }
    // Secondary text and the gold headings sit on the panel too.
    expect(contrast(ui.muted, ui.panelBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.muted, ui.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.gold, ui.panelBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.fg, ui.highlight)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.fg, ui.hover)).toBeGreaterThanOrEqual(4.5);
  });

  test("button text is readable on the button background (normal and primary)", () => {
    expect(contrast(ui.btnFg, ui.btnBg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(ui.primaryFg, ui.accent)).toBeGreaterThanOrEqual(4.5);
  });

  test("error text is readable on the error background", () => {
    expect(contrast(ui.errorFg, ui.errorBg)).toBeGreaterThanOrEqual(4.5);
  });

  test("borders and the focus ring stand out (3:1 for non-text parts)", () => {
    expect(contrast(ui.border, ui.panelBg)).toBeGreaterThanOrEqual(3);
    expect(contrast(ui.border, ui.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(ui.focus, ui.panelBg)).toBeGreaterThanOrEqual(3);
    expect(contrast(ui.focus, ui.bg)).toBeGreaterThanOrEqual(3);
    expect(contrast(ui.focus, ui.btnBg)).toBeGreaterThanOrEqual(3);
  });
});

describe.each([
  ["default", CARD_THEMES.default],
  ["highContrast", CARD_THEMES.highContrast],
] as const)("cards and file types in the %s theme", (_name, t) => {
  test("every category colour stands out on the card (3:1, WCAG 1.4.11)", () => {
    for (const c of CATEGORY_ORDER)
      expect(contrast(t.categories[c], t.card), c).toBeGreaterThanOrEqual(3);
  });
  test("tag text on every category pill is readable (4.5:1)", () => {
    for (const c of CATEGORY_ORDER)
      expect(contrast(t.ink, t.categories[c]), c).toBeGreaterThanOrEqual(4.5);
  });
  test("card text is readable on the card and the page", () => {
    for (const bg of [t.card, t.page]) {
      expect(contrast(t.text, bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(t.muted, bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
  test("card outlines, edges and the accent are visible on the page (3:1)", () => {
    expect(contrast(t.cardBorder, t.page)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.edge, t.page)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.accent, t.page)).toBeGreaterThanOrEqual(3);
    expect(contrast(t.accent, t.card)).toBeGreaterThanOrEqual(3);
  });
  test("eleven different category colours", () => {
    expect(new Set(CATEGORY_ORDER.map((c) => t.categories[c])).size).toBe(11);
  });
});

describe("styles.css", () => {
  const css = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "src", "styles.css"),
    "utf8",
  );

  // The :root block holds the default colours so the page looks right before any script runs.
  // They must stay equal to UI_COLORS.default (the values the contrast test above checks).
  test(":root defaults equal UI_COLORS.default", () => {
    const root = /:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const [name, value] of Object.entries(uiCssVars(UI_COLORS.default))) {
      expect(root.replace(/\s+/g, " ")).toContain(`${name}: ${value};`);
    }
  });

  test("no stray hex colours outside the :root block", () => {
    const rest = css.replace(/:root\s*\{[^}]*\}/, "");
    expect(rest.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
  });
});
