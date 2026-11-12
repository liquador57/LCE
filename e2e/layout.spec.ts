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
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
}

const hash = (page: Page): Promise<string> => page.evaluate(() => location.hash);
const radio = (page: Page, name: string) => page.getByRole("radio", { name, exact: true });

test("layout switch: button and v key, the link follows, the room you were in stays in view", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await loadFixture(page);

  const group = page.getByRole("radiogroup", { name: "Layout" });
  await expect(group).toBeVisible();
  await expect(radio(page, "Procedural")).toHaveAttribute("aria-checked", "true");
  expect(await hash(page)).not.toContain("layout");

  // 1. The button.
  await radio(page, "Direct ↓").click();
  await expect(radio(page, "Direct ↓")).toHaveAttribute("aria-checked", "true");
  await expect.poll(() => hash(page)).toContain("layout=down");
  await expect(page.locator(".status-line")).toHaveText("Layout: direct, top-down");
  await page.screenshot({ path: "e2e/__screens__/layout-down.png" });

  // 2. The v key cycles: right, then back to procedural (no layout in the link).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); // focus off the switch
  await page.keyboard.press("v");
  await expect.poll(() => hash(page)).toContain("layout=right");
  await expect(radio(page, "Direct →")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("v");
  await expect.poll(() => hash(page)).not.toContain("layout");
  await expect(radio(page, "Procedural")).toHaveAttribute("aria-checked", "true");

  // 4. Switch while inside a room: back on the overview, standing in that room.
  await page.locator(".place-btn", { hasText: /^Enter src\/util \(/ }).click();
  await expect(page.locator(".breadcrumb .crumb").last()).toHaveText("src/util");
  await radio(page, "Direct ↓").click();
  await expect.poll(() => hash(page)).toContain("layout=down");
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(1); // the overview
  await expect(page.locator(".details")).toContainText("src/util");

  // 6. Radiogroup keyboard: exactly one checked; ArrowRight moves to (and picks) the next one.
  await expect(group.locator('[aria-checked="true"]')).toHaveCount(1);
  await radio(page, "Direct ↓").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => hash(page)).toContain("layout=right");
  await expect(radio(page, "Direct →")).toBeFocused();

  expect(errors).toEqual([]);
});

test("a link with layout=down opens in the top-down layout", async ({ page }) => {
  // 3. A local link carries the settings; they apply once the folder is given.
  await loadFixture(page, "#src=local&seed=amber-3&fog=0&gv=2&layout=down");
  await expect(radio(page, "Direct ↓")).toHaveAttribute("aria-checked", "true");
  expect(await hash(page)).toContain("layout=down");
});

test("switching from an old (v1) link writes the current generator version", async ({ page }) => {
  await loadFixture(page, "#src=local&seed=amber-3&fog=0&gv=1");
  await page.keyboard.press("v");
  await expect.poll(() => hash(page)).toContain("layout=down");
  expect(await hash(page)).toContain("gv=2");
});

test("quick double switch: the checked button always matches the map in the link", async ({
  page,
}) => {
  await loadFixture(page);
  await radio(page, "Procedural").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight"); // may arrive while the first switch is still busy
  await page.waitForTimeout(500);
  const h = await hash(page);
  const expected = h.includes("layout=right")
    ? "Direct →"
    : h.includes("layout=down")
      ? "Direct ↓"
      : "Procedural";
  await expect(radio(page, expected)).toHaveAttribute("aria-checked", "true");
  await expect(
    page.getByRole("radiogroup", { name: "Layout" }).locator('[aria-checked="true"]'),
  ).toHaveCount(1);
});

test("Alt+Arrow on the switch is left to the browser (no layout change)", async ({ page }) => {
  await loadFixture(page);
  await radio(page, "Procedural").focus();
  const prevented = await page.evaluate(() => {
    const target = document.activeElement as HTMLElement;
    const e = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      altKey: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(e);
    return e.defaultPrevented;
  });
  expect(prevented).toBe(false);
  await page.waitForTimeout(300);
  expect(await hash(page)).not.toContain("layout");
});

test("a pressed toggle stays gold while hovered", async ({ page }) => {
  await loadFixture(page);
  const fog = page.getByRole("button", { name: "Fog", exact: true });
  await fog.click();
  await fog.hover();
  const bg = await fog.evaluate((el) => getComputedStyle(el).backgroundColor);
  const gold = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.color = "var(--lce-gold)";
    document.body.append(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  });
  expect(bg).toBe(gold);
});
