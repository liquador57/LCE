import { expect, test } from "@playwright/test";
import { readFixture } from "./fixture";

test("fog of war: F toggles it, the link follows, exploring raises the percentage and is saved", async ({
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

  // Off by default: no counter, link says fog=0.
  const fogButton = page.getByRole("button", { name: "Fog", exact: true });
  await expect(fogButton).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".fog-percent")).toBeHidden();
  expect(await page.evaluate(() => location.hash)).toContain("fog=0");

  // F turns it on: the button is pressed, the counter shows and the link carries fog=1.
  await page.keyboard.press("f");
  await expect(fogButton).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => location.hash)).toContain("fog=1");
  const percent = page.locator(".fog-percent");
  await expect(percent).toBeVisible();
  const read = async (): Promise<number> =>
    Number(/(\d+)%/.exec((await percent.textContent()) ?? "")?.[1]);
  const before = await read();
  expect(before).toBeGreaterThan(0); // the entrance is explored from the start
  expect(before).toBeLessThan(100);

  // With fog on, the list shows explored rooms plus passages; using a passage explores that room.
  const passage = page.locator(".place-btn", { hasText: /^Unexplored passage to / }).first();
  await expect(passage).toBeVisible();
  await passage.click();
  await expect.poll(read).toBeGreaterThan(before);

  // Progress is saved under the repo + seed key (the debounce is 500 ms).
  const seed = await page.evaluate(() => new URLSearchParams(location.hash.slice(1)).get("seed"));
  await expect
    .poll(() =>
      page.evaluate(
        (k) => (JSON.parse(localStorage.getItem(k) ?? "[]") as string[]).length,
        `lce:explored:local:sample-repo:${seed}`,
      ),
    )
    .toBeGreaterThanOrEqual(2);

  await page.screenshot({ path: "e2e/__screens__/fog.png" });

  // Reset (inline confirm) goes back to the entrance only.
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Yes", exact: true }).click();
  await expect.poll(read).toBe(before);

  // F again turns it off and the link follows.
  await page.keyboard.press("f");
  await expect(fogButton).toHaveAttribute("aria-pressed", "false");
  expect(await page.evaluate(() => location.hash)).toContain("fog=0");

  expect(errors).toEqual([]);
});
