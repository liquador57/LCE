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
    fog: "rgba(5, 5, 8, 0.88)",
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
    fog: "rgba(0, 0, 0, 0.92)",
  },
};
