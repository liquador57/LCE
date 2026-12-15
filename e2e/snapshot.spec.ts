import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// These tests run against the production build (see playwright.config.ts): the dev server cannot export.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "sample-repo");

test("the app shell is one script and one stylesheet (the export inlines exactly these)", () => {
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
  // Open one file first: its line and TODO counts travel with the snapshot.
  await page.locator(".place-btn", { hasText: /^src, / }).click();
  await page.locator(".place-btn", { hasText: /^src\/util, / }).click();
  await page.getByRole("button", { name: "Show files" }).click();
  await page.getByRole("button", { name: /^strings\.ts,/ }).click();
  await expect(page.locator(".code-view .details-title")).toHaveText("src/util/strings.ts");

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

/** In an opened snapshot: finds strings.ts with the search and opens it. */
async function openStrings(offline: Page): Promise<void> {
  await offline.getByRole("button", { name: "Search" }).click();
  const input = offline.getByRole("combobox", { name: "Search files and folders" });
  await input.fill("util/strings");
  await input.press("Enter");
  await expect(offline.locator(".code-view .details-title")).toHaveText("src/util/strings.ts");
}

test("a snapshot without contents opens from disk, offline, and says its files were not included", async ({
  page,
  browser,
}, testInfo) => {
  const { path, name } = await exportFixture(page, testInfo, false);
  expect(name).toMatch(/^lce-sample-repo-\d{4}-\d{2}-\d{2}\.html$/);

  const offline = await browser.newPage();
  const { requests, errors } = await openSnapshot(offline, path);
  await expect(offline.locator(".breadcrumb .crumb").first()).toHaveText("sample-repo");
  await expect(offline.locator(".snapshot-badge")).toHaveText("Snapshot");
  await expect(offline.getByRole("button", { name: "Share" })).toHaveCount(0);
  // Hand tracking needs the hand pack from a web origin: a snapshot never offers the camera.
  await expect(offline.getByRole("button", { name: "Turn on camera" })).toHaveCount(0);
  // The folder that was selected at export time is selected again.
  await expect(offline.locator(".details .details-title")).toHaveText("util");

  await openStrings(offline);
  await expect(offline.locator(".code-view")).toContainText(
    "File contents were not included in this snapshot.",
  );
  // The counts of the file opened before the export travelled with it.
  await expect(offline.locator(".code-view .detail-rows")).toContainText("TODO notes");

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

test("a snapshot with contents shows the code and its outline", async ({
  page,
  browser,
}, testInfo) => {
  const { path } = await exportFixture(page, testInfo, true);
  const offline = await browser.newPage();
  const { errors } = await openSnapshot(offline, path);
  await openStrings(offline);
  await expect(offline.locator(".code-view .code-body")).toContainText("TODO");
  await expect(offline.getByRole("button", { name: "upper (line 2)" })).toHaveCount(1);
  expect(errors).toEqual([]);
  await offline.close();
});
