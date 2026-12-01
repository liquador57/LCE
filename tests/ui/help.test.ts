import { describe, expect, test } from "vitest";
import { keyCommand } from "../../src/ui/explorer";
import { HELP_ROWS, keyLabel } from "../../src/ui/helpLogic";

// Every key keyCommand understands (spec section 7). Keep in step with keyCommand.
const ALL_KEYS = [
  "w",
  "a",
  "s",
  "d",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Enter",
  "e",
  "Escape",
  "Backspace",
  "/",
  "+",
  "=",
  "-",
  "m",
  "l",
  "f",
  "3",
  "0",
  "?",
];

describe("help overlay content", () => {
  const listed = new Set(HELP_ROWS.flatMap((r) => r.keys));

  test("lists every key the explorer understands", () => {
    for (const k of ALL_KEYS) {
      expect(keyCommand(k), `keyCommand(${k})`).not.toBeNull();
      expect(listed.has(k), `help lists ${k}`).toBe(true);
    }
  });

  test("lists nothing the explorer ignores", () => {
    for (const k of listed) expect(keyCommand(k), `keyCommand(${k})`).not.toBeNull();
  });

  test("keyLabel gives readable names", () => {
    expect(keyLabel("ArrowUp")).toBe("↑");
    expect(keyLabel("Escape")).toBe("Esc");
    expect(keyLabel("w")).toBe("W");
    expect(keyLabel("?")).toBe("?");
  });

  test("? asks for the help overlay", () => {
    expect(keyCommand("?")).toEqual({ type: "help" });
  });
});
