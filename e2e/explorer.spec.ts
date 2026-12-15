import { expect, test, type Page } from "@playwright/test";
import { readFixture } from "./fixture";

// The code explorer on the dev server, with the sample repo loaded through the dev-only test hook.

async function load(page: Page, hash = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/" + hash);
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    readFixture(),
    "sample-repo",
  ] as const);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  await page.waitForFunction(() => window.__lceExplorer !== undefined);
  return errors;
}

const state = (page: Page) => page.evaluate(() => window.__lceExplorer!.state());
/** Takes keyboard focus off any button, so keys reach the explorer. */
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
const camera = (page: Page) => page.evaluate(() => window.__lceExplorer!.camera());
/** Zooms so cards are big enough to click (the fixture's overview may draw them small), then returns a card's centre. */
async function centreOf(page: Page, id: string): Promise<{ x: number; y: number }> {
  const r = await page.evaluate((i) => window.__lceExplorer!.cardRect(i), id);
  if (!r) throw new Error(`no card ${id}`);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

test("home page speaks plainly; the explorer opens with every folder listed", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("See a repository as a map of its folders.")).toBeVisible();
  const errors = await load(page);
  await expect(page.locator(".status-line")).toContainText(/^sample-repo: \d+ folders\./);
  const list = page.locator(".places-list .place-btn");
  await expect(list.first()).toHaveText(/^sample-repo \(repository root\), 4 files, 6 folders$/);
  await expect(page.getByRole("button", { name: /^src, 2 files, 3 folders$/ })).toBeVisible();
  expect(new URL(page.url()).hash).toBe("#src=local&lv=1");
  await expect(page.locator("body")).not.toContainText(/dungeon|room|seed/i);
  expect(errors).toEqual([]);
});

test("click a card to select it, again for its files, then open a file; Escape walks back", async ({
  page,
}) => {
  await load(page);
  const p = await centreOf(page, "docs");
  await page.mouse.click(p.x, p.y);
  expect((await state(page)).selected).toBe("docs");
  const details = page.locator(".details");
  await expect(details.locator(".details-title")).toHaveText("docs");
  await expect(details).toContainText("DOCS 4");
  expect(new URL(page.url()).hash).toBe("#src=local&lv=1&focus=docs");

  await page.mouse.click(p.x, p.y);
  const chips = page.locator(".file-chip");
  await expect(chips).toHaveCount(4);
  for (const box of await chips.evaluateAll((els) => els.map((e) => e.getBoundingClientRect())))
    expect(box.height).toBeGreaterThanOrEqual(48); // big enough for a hand cursor
  await expect(chips.first().locator(".type-pill")).toHaveText("MD");

  await page.getByRole("button", { name: /^api\.md,/ }).click();
  await expect(page.locator(".code-view .details-title")).toHaveText("docs/api.md");
  await expect(page.locator(".code-view .code-line").first()).toBeVisible();

  await blur(page);
  await page.keyboard.press("Escape");
  expect((await state(page)).file).toBeNull();
  await page.keyboard.press("Escape");
  expect((await state(page)).sheet).toBeNull();
  await page.keyboard.press("Escape");
  expect((await state(page)).selected).toBeNull();
  await expect(page.locator(".side-panel")).toBeHidden();
});

test("wheel zooms around the pointer, drag pans, 0 shows everything", async ({ page }) => {
  await load(page);
  const fit = await camera(page);
  await page.mouse.move(400, 360);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(fit.zoom * 1.5);
  const before = await camera(page);
  await page.mouse.move(500, 400);
  await page.mouse.down();
  await page.mouse.move(600, 450, { steps: 5 });
  await page.mouse.up();
  const after = await camera(page);
  expect(after.x).toBeLessThan(before.x); // content moved right: the view's origin moved left
  await page.keyboard.press("0");
  await expect.poll(async () => (await camera(page)).zoom).toBeCloseTo(fit.zoom, 3);
});

test("keyboard: arrows select, Enter shows files, f zooms to the folder", async ({ page }) => {
  await load(page);
  await page.keyboard.press("ArrowDown");
  expect((await state(page)).selected).toBe(""); // the first arrow selects the root
  await page.keyboard.press("ArrowDown");
  expect((await state(page)).selected).not.toBe("");
  const z0 = (await camera(page)).zoom;
  await page.keyboard.press("f");
  expect((await state(page)).focused).not.toBeNull();
  await expect.poll(async () => (await camera(page)).zoom).not.toBeCloseTo(z0, 5);
  await blur(page);
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await state(page)).sheet).not.toBeNull();
});

test("type filter: the legend toggles a category and a row says what is shown", async ({
  page,
}) => {
  await load(page);
  await page.getByRole("button", { name: "Types" }).click();
  const docs = page.locator(".legend-row", { hasText: "Docs" });
  await docs.click();
  await expect(docs).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".filter-row")).toContainText("Showing folders with: Docs");
  expect((await state(page)).filter).toEqual(["docs"]);
  await page.locator(".filter-row").getByRole("button", { name: "Clear" }).click();
  await expect(page.locator(".filter-row")).toBeHidden();
});

test("search finds a file and opens it; type: limits the results", async ({ page }) => {
  await load(page);
  await page.keyboard.press("/");
  const input = page.getByRole("combobox", { name: "Search files and folders" });
  await input.fill("type:md api");
  await expect(page.locator(".search-results li").first()).toContainText("docs/api.md");
  await input.fill("type:css strings");
  await expect(page.locator(".search-results")).toContainText("No matches");
  await input.fill("strings");
  await input.press("Enter");
  await expect(page.locator(".code-view .details-title")).toHaveText("src/util/strings.ts");
  expect((await state(page)).selected).toBe("src/util");
});

test("links: a local link asks for the folder; an old dungeon link still opens home cleanly", async ({
  page,
}) => {
  await page.goto("/#src=local&lv=1&focus=docs");
  await expect(page.getByText("Drop the folder this link was made from.")).toBeVisible();
  await load(page, "#src=local&lv=1&focus=docs");
  expect((await state(page)).selected).toBe("docs"); // the link's folder is selected
  await page.goto("about:blank"); // a hash-only change would not reload the page
  await page.goto("/#src=local&seed=test-1&fog=0&gv=2");
  await expect(page.getByText("Drop the folder this link was made from.")).toBeVisible();
  await expect(page.locator(".error")).toBeHidden();
});

test("help lists the keys and the hand gestures", async ({ page }) => {
  await load(page);
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Help" });
  await expect(dialog).toContainText("Select the nearest folder that way");
  await expect(dialog).toContainText("Hold an open palm");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("touch: two fingers spreading zoom in; a tap selects", async ({ page }) => {
  await load(page);
  const z0 = (await camera(page)).zoom;
  // Synthetic touch pointers on the canvas (Playwright's mouse is a single pointer).
  await page.evaluate(() => {
    const c = document.querySelector("canvas.map-canvas") as HTMLCanvasElement;
    const fire = (type: string, id: number, x: number, y: number) =>
      c.dispatchEvent(
        new PointerEvent(type, {
          pointerId: id,
          pointerType: "touch",
          clientX: x,
          clientY: y,
          bubbles: true,
          isPrimary: id === 1,
        }),
      );
    c.setPointerCapture = () => {}; // synthetic pointers cannot be captured
    fire("pointerdown", 1, 600, 400);
    fire("pointerdown", 2, 680, 400);
    for (let i = 1; i <= 10; i++) {
      fire("pointermove", 1, 600 - i * 12, 400);
      fire("pointermove", 2, 680 + i * 12, 400);
    }
    fire("pointerup", 1, 480, 400);
    fire("pointerup", 2, 800, 400);
  });
  expect((await camera(page)).zoom).toBeGreaterThan(z0 * 2);
  expect((await state(page)).selected).toBeNull(); // a pinch is never a tap

  await page.keyboard.press("0");
  const p = await centreOf(page, "docs");
  await page.evaluate(({ x, y }) => {
    const c = document.querySelector("canvas.map-canvas") as HTMLCanvasElement;
    c.setPointerCapture = () => {};
    for (const type of ["pointerdown", "pointerup"])
      c.dispatchEvent(
        new PointerEvent(type, {
          pointerId: 9,
          pointerType: "touch",
          clientX: x,
          clientY: y,
          bubbles: true,
        }),
      );
  }, p);
  expect((await state(page)).selected).toBe("docs");
});
