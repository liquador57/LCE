import { describe, expect, test } from "vitest";
import { keyToCommand } from "../../src/input/keyboard";
import { HAND_ROWS, HELP_ROWS, keyLabel } from "../../src/ui/helpLogic";

const view = { w: 1000, h: 600 };
const cmd = (k: string) =>
  k.startsWith("Shift+")
    ? keyToCommand({ key: k.slice(6), shiftKey: true }, view)
    : keyToCommand({ key: k, shiftKey: false }, view);

// Every key keyToCommand understands (spec-explorer.md section 10.2). Keep in step with it.
const ALL_KEYS = [
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Shift+ArrowUp",
  "Shift+ArrowDown",
  "Shift+ArrowLeft",
  "Shift+ArrowRight",
  "Enter",
  "Escape",
  "Backspace",
  "/",
  "+",
  "=",
  "-",
  "0",
  "f",
  "l",
  "?",
];

describe("help overlay content", () => {
  const listed = new Set(HELP_ROWS.flatMap((r) => r.keys));

  test("lists every key the explorer understands", () => {
    for (const k of ALL_KEYS) {
      expect(cmd(k), `keyToCommand(${k})`).not.toBeNull();
      expect(listed.has(k), `help lists ${k}`).toBe(true);
    }
  });

  test("lists nothing the explorer ignores", () => {
    for (const k of listed) expect(cmd(k), `keyToCommand(${k})`).not.toBeNull();
  });

  test("the old walking keys do nothing", () => {
    for (const k of ["w", "a", "s", "d", "e", "m", "v", "3"]) expect(cmd(k), k).toBeNull();
  });

  test("lists the hand gestures", () => {
    expect(HAND_ROWS.map((r) => r.does)).toEqual(
      expect.arrayContaining(["Move the cursor", "Zoom", "Back"]),
    );
  });

  test("keyLabel gives readable names", () => {
    expect(keyLabel("ArrowUp")).toBe("↑");
    expect(keyLabel("Escape")).toBe("Esc");
    expect(keyLabel("f")).toBe("F");
    expect(keyLabel("Shift+ArrowLeft")).toBe("Shift ←");
  });
});

describe("keyToCommand", () => {
  test("arrows select; Shift+arrows pan; zoom keys zoom around the middle", () => {
    expect(cmd("ArrowRight")).toEqual({ type: "moveSelection", dir: "right" });
    expect(cmd("Shift+ArrowRight")).toEqual({ type: "panBy", dx: -80, dy: 0 });
    expect(cmd("+")).toEqual({ type: "zoomAt", x: 500, y: 300, factor: 1.25 });
    expect(cmd("?")).toEqual({ type: "openHelp" });
    expect(cmd("F")).toEqual({ type: "focusSelected" });
  });
});
