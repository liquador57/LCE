import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// These tests run against the production build (see playwright.config.ts): the dev server cannot export.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "sample-repo");

test("the build is one script and one stylesheet (the export inlines exactly these)", () => {
  const assets = readdirSync(join(ROOT, "dist", "assets"));
  expect(assets.filter((f) => f.endsWith(".js"))).toHaveLength(1);
  expect(assets.filter((f) => f.endsWith(".css"))).toHaveLength(1);
  expect(assets).toHaveLength(2);
});

/** Opens the fixture folder through the real "Choose folder" input and exports a snapshot; returns the saved file's path. */
async function exportFixture(
  page: Page,
  testInfo: TestInfo,
  includeContents: boolean,
): Promise<{ path: string; name: string }> {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  await expect(page.locator(".scan-chip")).toContainText("Scan complete"); // the snapshot carries the scan results

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Export snapshot…" }).click();
  const checkbox = page.getByLabel(
    "Include file contents (larger file; anyone you send it to can read the code)",
  );
  await expect(checkbox).not.toBeChecked(); // contents are opt-in
  if (includeContents) await checkbox.check();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const file = await download;
  const path = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(path);
  await expect(page.locator(".share-popover")).toContainText("Saved lce-sample-repo-");
  return { path, name: file.suggestedFilename() };
}

/** Opens the saved file from disk and records every request it makes. */
async function openSnapshot(
  page: Page,
  path: string,
): Promise<{ requests: string[]; errors: string[] }> {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(pathToFileURL(path).href);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  return { requests, errors };
}

test("a snapshot without contents opens from disk, offline, and says its files were not included", async ({
  page,
  browser,
}, testInfo) => {
  const { path, name } = await exportFixture(page, testInfo, false);
  expect(name).toMatch(/^lce-sample-repo-[a-z]+-\d+\.html$/);

  const offline = await browser.newPage();
  const { requests, errors } = await openSnapshot(offline, path);
  await expect(offline.locator(".breadcrumb .crumb").first()).toHaveText("sample-repo");
  await expect(offline.locator(".snapshot-badge")).toHaveText("Snapshot");
  await expect(offline.getByRole("button", { name: "Share" })).toHaveCount(0);

  // Same seed as the export.
  const seed = name.replace(/^lce-sample-repo-/, "").replace(/\.html$/, "");
  await expect(offline.locator(".seed-input")).toHaveValue(seed);

  // Walk in: a room, then a file. Its text is not in the file, so the code view says so; the scan still gave it traps.
  await offline.locator(".place-btn", { hasText: /^Enter src\/util \(/ }).click();
  await offline.locator(".place-btn", { hasText: /^Open src\/util\/strings\.ts$/ }).click();
  await expect(offline.locator(".breadcrumb .crumb").last()).toHaveText("strings.ts");
  await expect(offline.locator(".code-body")).toContainText(
    "File contents were not included in this snapshot.",
  );
  await expect(
    offline.locator(".place-btn", { hasText: /^TODO, line \d+$/ }).first(),
  ).toBeVisible();
  await expect(offline.locator(".place-btn", { hasText: /^Function / })).toHaveCount(0); // no chests without the text

  // Rerolling the seed still works offline.
  await offline.keyboard.press("Escape");
  await offline.getByRole("button", { name: "Reroll" }).click();
  await expect(offline.locator(".seed-input")).not.toHaveValue(seed);
  await expect(offline.locator("canvas.map-canvas")).toBeVisible();

  // The page's own policy forbids the network, and nothing but the file itself was requested.
  const blocked = await offline.evaluate(() =>
    fetch("https://api.github.com/").then(
      () => "reached",
      () => "blocked",
    ),
  );
  expect(blocked).toBe("blocked");
  expect(
    requests.filter(
      (u) => !u.startsWith("file:") && !u.startsWith("blob:") && !u.startsWith("data:"),
    ),
  ).toEqual([]);
  expect(errors).toEqual([]);
  await offline.screenshot({ path: "e2e/__screens__/m5-snapshot.png" });
  await offline.close();
});

test("a snapshot with contents shows the code and the function chests", async ({
  page,
  browser,
}, testInfo) => {
  const { path } = await exportFixture(page, testInfo, true);
  const offline = await browser.newPage();
  const { errors } = await openSnapshot(offline, path);
  await offline.locator(".place-btn", { hasText: /^Enter src\/util \(/ }).click();
  await offline.locator(".place-btn", { hasText: /^Open src\/util\/strings\.ts$/ }).click();
  await expect(offline.locator(".code-body")).toContainText("TODO");
  await expect(offline.locator(".place-btn", { hasText: /^Function upper, line 2$/ })).toHaveCount(
    1,
  );
  expect(errors).toEqual([]);
  await offline.close();
});

test("a snapshot exported in the top-down layout reopens in it", async ({
  page,
  browser,
}, testInfo) => {
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(page.locator(".scan-chip")).toContainText("Scan complete");
  await page.getByRole("radio", { name: "Direct ↓", exact: true }).click();
  await expect.poll(() => page.evaluate(() => location.hash)).toContain("layout=down");

  await page.getByRole("button", { name: "Share" }).click();
  await page.getByRole("button", { name: "Export snapshot…" }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const file = await download;
  const path = testInfo.outputPath(file.suggestedFilename());
  await file.saveAs(path);

  const offline = await browser.newPage();
  const { errors } = await openSnapshot(offline, path);
  await expect(offline.getByRole("radio", { name: "Direct ↓", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  // The switch works offline too (the snapshot holds the tree, not a finished map).
  await offline.getByRole("radio", { name: "Procedural", exact: true }).click();
  await expect(offline.getByRole("radio", { name: "Procedural", exact: true })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  expect(errors).toEqual([]);
  await offline.close();
});
