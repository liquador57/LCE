import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE = join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "sample-repo");

/** Reads the fixture repo as { path, content } text files (binary files such as the .png are skipped). */
function readFixture(): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    for (const d of readdirSync(join(FIXTURE, rel), { withFileTypes: true })) {
      const path = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) stack.push(path);
      else if (!d.name.endsWith(".png")) out.push({ path, content: readFileSync(join(FIXTURE, path), "utf8") });
    }
  }
  return out;
}

test("walk the fixture: map, a11y list, room, file, code view, back up", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  const files = readFixture();
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [files, "sample-repo"] as const);

  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  const crumbs = page.locator(".breadcrumb .crumb");
  await expect(crumbs).toHaveCount(1);
  await expect(crumbs.first()).toHaveText("sample-repo");

  // Signals: the entrance's details list the counts, and the fixture has tests (so no "no tests" note).
  await expect(page.locator(".detail-rows", { hasText: "Signals" })).toContainText("Bosses:");

  // Walking: the player moves (or bumps a wall) without crashing, and the root stays the first segment.
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowRight");
  await expect(crumbs.first()).toHaveText("sample-repo");

  // Enter a normal room through the accessibility list.
  const enterRoom = page.locator(".place-btn", { hasText: /^Enter src\/util \(/ });
  await enterRoom.click();
  await expect(crumbs).toHaveCount(2);

  // Open a file through the list; the code view shows its text.
  await page.locator(".place-btn", { hasText: /^Open src\/util\/strings\.ts$/ }).click();
  await expect(crumbs).toHaveCount(3);
  await expect(crumbs.last()).toHaveText("strings.ts");
  await expect(page.locator(".code-body")).toContainText("TODO");
  // The file's details explain its signals (the dropped fixture was just modified, so it glows).
  await expect(page.locator(".detail-rows", { hasText: "Glow" })).toContainText("Modified in the last 14 days");

  // Outline chests: strings.ts has functions, listed with their kind and line.
  await expect(page.locator('.place-btn', { hasText: /^Function upper, line 2$/ })).toHaveCount(1);

  // A chest or trap button scrolls to and highlights its line.
  await page.locator(".place-btn", { hasText: /^TODO, line \d+$/ }).first().click();
  await expect(page.locator(".code-line.hl")).toHaveCount(1);

  await page.screenshot({ path: "e2e/__screens__/m3.png" });

  // Escape goes back up one level.
  await page.keyboard.press("Escape");
  await expect(crumbs).toHaveCount(2);

  // A breadcrumb click jumps to the root.
  await crumbs.first().click();
  await expect(crumbs).toHaveCount(1);

  expect(errors).toEqual([]);
});
