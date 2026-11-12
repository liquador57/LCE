import { describe, expect, test } from "vitest";
import { PRIVACY_LINE, describeError, readingText } from "../../src/ui/home";

describe("describeError", () => {
  test("maps known codes to the specified sentences", () => {
    expect(describeError("not_found", "x")).toBe("Repository not found or private.");
    expect(describeError("not_found", "Repository not found or private")).toBe(
      "Repository not found or private.",
    );
    // A missing branch/tag/commit: the scanner's message mentions the ref.
    expect(describeError("not_found", "Repository or ref not found")).toBe(
      "Repository or ref not found (or the repository is private).",
    );
    expect(describeError("network", "x")).toBe("Network error — check your connection.");
  });

  test("rate_limited mentions the local reset time", () => {
    const resetAt = Date.UTC(2024, 0, 1, 12, 34);
    const text = describeError("rate_limited", "x", resetAt);
    expect(text).toMatch(
      /^GitHub rate limit reached\. Try again after \d{2}:\d{2}, or drop a local clone of the repo\.$/,
    );
  });

  test("rate_limited never prints 24:xx for the first minutes after midnight", () => {
    const resetAt = new Date(2024, 0, 2, 0, 5).getTime(); // 00:05 local time
    expect(describeError("rate_limited", "x", resetAt)).toContain("after 00:05,");
  });

  test("rate_limited without a reset time says later", () => {
    expect(describeError("rate_limited", "x")).toContain("Try again after later");
  });

  test("a dead worker tells the user to reload", () => {
    expect(describeError("worker_failed", "x")).toBe(
      "Something went wrong loading the explorer. Reload the page.",
    );
  });

  test("other codes show the message", () => {
    expect(describeError("bad_input", "Enter a GitHub repo like owner/repo")).toBe(
      "Enter a GitHub repo like owner/repo",
    );
    expect(describeError("internal", "boom")).toBe("boom");
  });

  test("reading-folder progress line", () => {
    expect(readingText(0)).toBe("Reading folder… 0 files");
    expect(readingText(1234)).toBe("Reading folder… 1234 files");
  });

  test("privacy line is the exact specified copy", () => {
    expect(PRIVACY_LINE).toBe("Your folder is read in this browser and never uploaded.");
  });
});
