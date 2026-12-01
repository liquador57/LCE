// The 3D view switch (spec-3d.md section 2): the saved preference, the WebGL check, the `3` and `0`
// keys and their help rows. The button's DOM behaviour is covered in e2e/view3d.spec.ts (Vitest runs
// in Node here, without a DOM).
import { describe, expect, test } from "vitest";
import { load3dPref, save3dPref, webglAvailable } from "../../src/ui/view3dControl";
import { keyCommand } from "../../src/ui/explorer";
import { HELP_ROWS } from "../../src/ui/helpLogic";

const reading = (value: string | null): Pick<Storage, "getItem"> => ({
  getItem: (key) => (key === "lce.view3d" ? value : null),
});

describe("load3dPref", () => {
  test('only a saved "on" turns 3D on', () => {
    expect(load3dPref(reading("on"))).toBe(true);
    expect(load3dPref(reading("off"))).toBe(false);
    expect(load3dPref(reading(null))).toBe(false);
    expect(load3dPref(reading("yes"))).toBe(false);
  });

  test("storage that throws, or no storage at all, means off", () => {
    const broken: Pick<Storage, "getItem"> = {
      getItem: () => {
        throw new Error("blocked");
      },
    };
    expect(load3dPref(broken)).toBe(false);
    expect(load3dPref(null)).toBe(false);
  });
});

describe("save3dPref", () => {
  test('writes "on" / "off" under lce.view3d', () => {
    const written: [string, string][] = [];
    const store: Pick<Storage, "setItem"> = { setItem: (k, v) => void written.push([k, v]) };
    save3dPref(true, store);
    save3dPref(false, store);
    expect(written).toEqual([
      ["lce.view3d", "on"],
      ["lce.view3d", "off"],
    ]);
  });

  test("storage that throws, or no storage at all, is ignored", () => {
    const broken: Pick<Storage, "setItem"> = {
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(() => save3dPref(true, broken)).not.toThrow();
    expect(() => save3dPref(false, null)).not.toThrow();
  });
});

describe("webglAvailable", () => {
  test("is false where there is no canvas to ask (no DOM)", () => {
    expect(webglAvailable()).toBe(false);
  });
});

describe("keys and help", () => {
  test("3 switches the 3D view, 0 resets its camera", () => {
    expect(keyCommand("3")).toEqual({ type: "toggle", what: "view3d" });
    expect(keyCommand("0")).toEqual({ type: "resetCamera" });
    expect(keyCommand("4")).toBeNull();
  });

  test("the help list explains 3 and 0", () => {
    expect(HELP_ROWS).toContainEqual({ keys: ["3"], does: "Switch the 3D view on or off" });
    expect(HELP_ROWS).toContainEqual({ keys: ["0"], does: "3D view: look straight down again" });
  });
});
