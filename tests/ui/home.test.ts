import { describe, expect, test } from "vitest";
import { PRIVACY_LINE, describeError } from "../../src/ui/home";

describe("describeError", () => {
  test("maps known codes to the specified sentences", () => {
    expect(describeError("not_found", "x")).toBe("Repository not found or private.");
    expect(describeError("network", "x")).toBe("Network error — check your connection.");
  });

  test("rate_limited mentions the local reset time", () => {
    const resetAt = Date.UTC(2024, 0, 1, 12, 34);
    const text = describeError("rate_limited", "x", resetAt);
    expect(text).toMatch(/^GitHub rate limit reached\. Try again after \d{2}:\d{2}, or drop a local clone of the repo\.$/);
  });

  test("other codes show the message", () => {
    expect(describeError("bad_input", "Enter a GitHub repo like owner/repo")).toBe("Enter a GitHub repo like owner/repo");
    expect(describeError("internal", "boom")).toBe("boom");
  });

  test("privacy line is the exact specified copy", () => {
    expect(PRIVACY_LINE).toBe("Your folder is read in this browser and never uploaded.");
  });
});
