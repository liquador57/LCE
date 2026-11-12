// The high-contrast theme: which one is on, how the choice is remembered, and the toggle button.
//
// The choice is: the user's saved answer if there is one, otherwise the system setting
// (`prefers-contrast: more`). Turning it on does two things: the page colours switch (CSS variables
// on <html>, values from palette.ts) and the map switches to the high-contrast tile colours
// (explorers listen with onThemeChange).

import { THEMES, UI_COLORS, uiCssVars, type Theme } from "../render/palette";

const STORAGE_KEY = "lce.contrast";

/** Pure rule: a saved "on" / "off" wins; anything else (nothing saved, junk) follows the system. */
export function resolveHighContrast(stored: string | null, prefersMore: boolean): boolean {
  if (stored === "on") return true;
  if (stored === "off") return false;
  return prefersMore;
}

// Storage can throw (private windows, blocked cookies), so every access is wrapped.
function readStored(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function writeStored(on: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // not saved; the choice still holds for this visit
  }
}

const systemMedia = (): MediaQueryList | null =>
  typeof matchMedia === "function" ? matchMedia("(prefers-contrast: more)") : null;

let high = false;
const listeners = new Set<(high: boolean) => void>();

/** Writes the page colours and the `data-contrast` marker for the current choice. */
function apply(): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(
    uiCssVars(high ? UI_COLORS.highContrast : UI_COLORS.default),
  )) {
    root.style.setProperty(name, value);
  }
  if (high) root.dataset["contrast"] = "high";
  else delete root.dataset["contrast"];
  for (const cb of listeners) cb(high);
}

/** Call once at startup, before anything is drawn. */
export function initTheme(): void {
  const media = systemMedia();
  high = resolveHighContrast(readStored(), media?.matches ?? false);
  apply();
  // If the system setting changes while the page is open, follow it unless the user has chosen.
  media?.addEventListener("change", () => {
    if (readStored() !== null) return;
    high = resolveHighContrast(null, media.matches);
    apply();
  });
}

export const isHighContrast = (): boolean => high;

/** The map colours for the current choice. */
export const currentTheme = (): Theme => (high ? THEMES.highContrast : THEMES.default);

/** The user's choice (saved). */
export function setHighContrast(on: boolean): void {
  if (on === high) return;
  high = on;
  writeStored(on);
  apply();
}

/** Runs `cb` whenever the theme changes. Returns the function that stops it. */
export function onThemeChange(cb: (high: boolean) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * A "High contrast" toggle button (aria-pressed). `compact` shows the shorter "Contrast" (the top bar is
 * crowded) while the accessible name stays "High contrast". `dispose` stops it listening once it is removed.
 */
export function mountContrastToggle(
  className: string,
  compact = false,
): { button: HTMLButtonElement; dispose(): void } {
  const button = document.createElement("button");
  button.type = "button";
  button.className = [className, "contrast-toggle"].filter(Boolean).join(" ");
  button.textContent = compact ? "Contrast" : "High contrast";
  button.setAttribute("aria-label", "High contrast");
  const sync = (): void => button.setAttribute("aria-pressed", String(high));
  sync();
  button.addEventListener("click", () => setHighContrast(!high));
  const stop = onThemeChange(sync);
  return { button, dispose: stop };
}
