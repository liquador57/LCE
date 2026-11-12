import { expect, test } from "@playwright/test";
import { readFixture } from "./fixture";

test("a local folder is scanned automatically: the chip completes and traps show up live", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    readFixture(),
    "sample-repo",
  ] as const);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();

  // The scan starts by itself and ends with a count (src/util/strings.ts alone has a TODO and a FIXME).
  const chip = page.locator(".scan-chip");
  await expect(chip).toContainText("Scan complete");
  await expect(chip).toContainText(/\d+ TODOs? found/);
  await expect(chip.locator(".scan-cancel")).toBeHidden();

  // The room holding that file now counts its traps, with the map unchanged.
  await page.locator(".place-btn", { hasText: /^Enter src\/util \(/ }).click();
  const signals = page.locator(".detail-rows", { hasText: "Traps:" });
  await expect(signals).toContainText(/Traps: [1-9]/);

  // Nothing here is a GitHub repo, so no consent banner appears.
  await expect(page.locator(".scan-banner")).toBeHidden();
  expect(errors).toEqual([]);
});
