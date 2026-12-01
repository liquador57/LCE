import { expect, test, type Page } from "@playwright/test";
import { readFixture } from "./fixture";

/** Loads the fixture repo like a dropped folder (dev server test hook). */
async function loadFixture(page: Page, hash = ""): Promise<void> {
  await page.goto("/" + hash);
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    readFixture(),
    "sample-repo",
  ] as const);
  await expect(page.locator("canvas.map-canvas:visible").first()).toBeVisible();
}

const toggle3d = (page: Page) => page.getByRole("button", { name: "3D", exact: true });
const canvas3d = (page: Page) => page.locator("canvas.map-canvas-3d");
const canvas2d = (page: Page) => page.locator("canvas.map-canvas:not(.map-canvas-3d)");
const visibleLabels = (page: Page) => page.locator(".label-3d:not([hidden])");

/** Turns keyboard focus away from any button, so letter keys reach the explorer. */
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

/** How many distinct colours a screenshot of the 3D canvas has (1 = blank). */
async function colourCount(page: Page): Promise<number> {
  const png = (await canvas3d(page).screenshot()).toString("base64");
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d");
    if (!ctx) return 0;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const seen = new Set<number>();
    for (let i = 0; i < d.length; i += 4 * 7)
      seen.add((d[i]! << 16) | (d[i + 1]! << 8) | d[i + 2]!);
    return seen.size;
  }, png);
}

test("3D toggle: button and the 3 key switch views, and it draws", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loadFixture(page);

  await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "false");
  await toggle3d(page).click();
  await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "true");
  await expect(canvas3d(page)).toBeVisible();
  await expect(canvas2d(page)).toBeHidden();
  await expect(page.locator(".status-line")).toHaveText("3D view on");
  await expect.poll(() => colourCount(page)).toBeGreaterThan(3);
  await page.screenshot({ path: "e2e/__screens__/view3d.png" });

  await blur(page);
  await page.keyboard.press("3");
  await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "false");
  await expect(canvas2d(page)).toBeVisible();
  await expect(canvas3d(page)).toBeHidden();
  await expect(page.locator(".status-line")).toHaveText("3D view off");
  expect(errors).toEqual([]);
});

test("3D: double-click enters the room under the cursor; 0 resets the camera", async ({ page }) => {
  await loadFixture(page);
  await toggle3d(page).click();
  await blur(page);
  // Drag to orbit, then 0 puts the camera straight overhead over the player again.
  const box = await canvas3d(page).boundingBox();
  if (!box) throw new Error("no 3D canvas");
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 60, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("0");
  // The player starts in the entrance room, at the centre of the screen.
  await page.mouse.dblclick(cx, cy);
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(2);
  await expect(canvas3d(page)).toBeVisible(); // still 3D inside the room
});

test("3D: the choice survives a reload", async ({ page }) => {
  await loadFixture(page);
  await toggle3d(page).click();
  await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "true");
  await loadFixture(page);
  await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "true");
  await expect(canvas3d(page)).toBeVisible();
});

test("3D: labels stay on screen after a resize", async ({ page }) => {
  await loadFixture(page);
  await toggle3d(page).click();
  await expect(visibleLabels(page).first()).toBeVisible();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect
    .poll(async () => {
      const b = await visibleLabels(page).first().boundingBox();
      return b !== null && b.x >= 0 && b.y >= 0 && b.x + b.width <= 900 && b.y + b.height <= 600;
    })
    .toBe(true);
});

test("3D: rooms, files and back up; fog hides labels", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loadFixture(page);
  await toggle3d(page).click();
  const labelsFogOff = await visibleLabels(page).count();
  expect(labelsFogOff).toBeGreaterThan(1);

  await page.locator(".place-btn", { hasText: /^Enter src\/util \(/ }).click();
  await expect(page.locator(".breadcrumb .crumb").last()).toHaveText("src/util");
  await expect(canvas3d(page)).toBeVisible();
  await page.locator(".place-btn", { hasText: /^Open src\/util\/strings\.ts$/ }).click();
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(3);
  await expect(canvas3d(page)).toBeVisible();
  await blur(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(1);
  await expect(canvas3d(page)).toBeVisible();

  await page.keyboard.press("f"); // fog on: unexplored rooms lose their names
  await expect.poll(() => visibleLabels(page).count()).toBeLessThan(labelsFogOff);
  expect(errors).toEqual([]);
});

test("3D: switching layout 20 times keeps 3D on and does not leak WebGL contexts", async ({
  page,
}) => {
  const warnings: string[] = [];
  page.on("console", (m) => warnings.push(m.text()));
  page.on("pageerror", (e) => warnings.push(e.message));
  await loadFixture(page);
  await toggle3d(page).click();
  await blur(page);
  for (let i = 0; i < 20; i++) {
    const before = await page.evaluate(() => location.hash);
    await page.keyboard.press("v");
    await expect.poll(() => page.evaluate(() => location.hash)).not.toBe(before);
    await expect(toggle3d(page)).toHaveAttribute("aria-pressed", "true");
  }
  await expect(canvas3d(page)).toBeVisible();
  expect(warnings.filter((w) => /too many active webgl contexts/i.test(w))).toEqual([]);
});

test("3D: uses the theme that was chosen while it was off", async ({ page }) => {
  await loadFixture(page);
  await toggle3d(page).click();
  const fg = () =>
    page.evaluate(() =>
      getComputedStyle(document.querySelector(".label-layer") as HTMLElement)
        .getPropertyValue("--label-3d-fg")
        .trim(),
    );
  const normal = await fg();
  await toggle3d(page).click(); // off
  await page.getByRole("button", { name: "High contrast" }).click();
  await toggle3d(page).click(); // on again
  await expect.poll(fg).not.toBe(normal);
});
