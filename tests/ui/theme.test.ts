import { describe, expect, test } from "vitest";
import { resolveHighContrast } from "../../src/ui/theme";

describe("resolveHighContrast", () => {
  test("a saved choice wins over the system preference", () => {
    expect(resolveHighContrast("on", false)).toBe(true);
    expect(resolveHighContrast("off", true)).toBe(false);
  });

  test("without a saved choice, prefers-contrast: more decides", () => {
    expect(resolveHighContrast(null, true)).toBe(true);
    expect(resolveHighContrast(null, false)).toBe(false);
  });

  test("garbage in storage is ignored", () => {
    expect(resolveHighContrast("banana", true)).toBe(true);
    expect(resolveHighContrast("banana", false)).toBe(false);
  });
});
