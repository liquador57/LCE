import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A tiny folder, enough to build a dungeon from.
const FILES = [
  { path: "README.md", content: "# demo\n" },
  { path: "src/a.ts", content: "export const a = 1;\n" },
  { path: "src/b.ts", content: "export const b = 2;\n" },
];

async function loadFolder(page: Page): Promise<void> {
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate((f) => window.__lceLoadFixture?.(f as never, "demo"), FILES);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
}

test("a local link asks for the folder, then uses the link's seed and writes it back", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/#src=local&seed=test-1&fog=0&gv=1");
  await expect(page.getByText("Drop the folder this link was made from.")).toBeVisible();
  await expect(
    page.getByText("Your folder is read in this browser and never uploaded."),
  ).toBeVisible();

  await loadFolder(page);
  await expect(page.locator(".seed-input")).toHaveValue("test-1");
  expect(new URL(page.url()).hash).toBe("#src=local&seed=test-1&fog=0&gv=1");
  await expect(page.locator(".link-notice")).toHaveCount(0); // same generator version: no notice

  // Share on a local folder explains instead of copying.
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.locator(".share-popover")).toContainText(
    "Local folders can't be shared by link",
  );
  await expect(page.getByRole("button", { name: "Export snapshot…" })).toBeDisabled();

  // Typing a seed and pressing Enter regenerates in place and updates the URL without adding history.
  const historyLength = await page.evaluate(() => history.length);
  await page.locator(".seed-input").fill("my seed & co");
  await page.locator(".seed-input").press("Enter");
  await expect.poll(() => new URL(page.url()).hash).toContain("seed=my%20seed%20%26%20co");
  await expect(page.locator(".seed-input")).toHaveValue("my seed & co");
  expect(await page.evaluate(() => history.length)).toBe(historyLength);

  // Reroll picks a new readable default seed (word-number).
  await page.getByRole("button", { name: "Reroll" }).click();
  await expect(page.locator(".seed-input")).toHaveValue(/^[a-z]+-\d+$/);
  await expect.poll(() => new URL(page.url()).hash).toMatch(/seed=[a-z]+-\d+&/);
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(1); // back at the overview

  await page.screenshot({ path: "e2e/__screens__/m4-link.png" });
  expect(errors).toEqual([]);
});

test("opening a repo without a link still writes a seed link", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByText("Drop the folder this link was made from.")).toBeHidden();
  await loadFolder(page);
  expect(new URL(page.url()).hash).toMatch(/^#src=local&seed=[a-z]+-\d+&fog=0&gv=1$/);
});

test("a link from another generator version shows a dismissible notice", async ({ page }) => {
  await page.goto("/#src=local&seed=old-1&fog=0&gv=99");
  await loadFolder(page);
  const notice = page.locator(".link-notice");
  await expect(notice).toContainText(
    "This link was made with an older generator; the map may differ.",
  );
  // A reroll rebuilds the explorer; the notice must survive it.
  await page.getByRole("button", { name: "Reroll" }).click();
  await expect(page.locator(".seed-input")).not.toHaveValue("old-1");
  await expect(notice).toHaveCount(1);
  await notice.getByRole("button", { name: "Dismiss" }).click();
  await expect(notice).toHaveCount(0);
});

test("a malformed link falls back to the home screen with the reason", async ({ page }) => {
  await page.goto("/#src=gh:octo/repo@abc&seed=x&fog=0&gv=1");
  await expect(page.locator(".error")).toContainText("40-character");
  await expect(page.getByPlaceholder("owner/repo or GitHub URL")).toBeVisible();
});

test("a GitHub link loads that commit with its seed, and Share copies the link", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const sha = "0123456789abcdef0123456789abcdef01234567";
  const treeBody = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "..", "tests", "fixtures", "github", "tree.json"),
    "utf8",
  );
  const urls: string[] = [];
  // Fake GitHub: the pinned commit resolves to itself, and the tree is the test fixture.
  await context.route("https://api.github.com/**", async (route) => {
    const url = route.request().url();
    urls.push(url);
    if (url.includes("/git/trees/"))
      await route.fulfill({ contentType: "application/json", body: treeBody });
    else await route.fulfill({ contentType: "text/plain", body: sha });
  });

  const hash = `#src=gh:octo/demo@${sha}&seed=ember-7&fog=0&gv=1`;
  await page.goto("/" + hash);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  await expect(page.locator(".breadcrumb .crumb").first()).toHaveText("demo");
  await expect(page.locator(".seed-input")).toHaveValue("ember-7");
  expect(urls.some((u) => u.includes(`/commits/${sha}`))).toBe(true);
  expect(new URL(page.url()).hash).toBe(hash);

  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.locator(".share-popover")).toContainText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(page.url());
});
