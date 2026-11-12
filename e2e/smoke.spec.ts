import { expect, test, type Page, type Route } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "tests",
  "fixtures",
  "sample-repo",
);

/** Reads the fixture repo as { path, content } text files (binary files such as the .png are skipped). */
function readFixture(): { path: string; content: string }[] {
  const out: { path: string; content: string }[] = [];
  const stack = [""];
  while (stack.length > 0) {
    const rel = stack.pop() as string;
    for (const d of readdirSync(join(FIXTURE, rel), { withFileTypes: true })) {
      const path = rel === "" ? d.name : `${rel}/${d.name}`;
      if (d.isDirectory()) stack.push(path);
      else if (!d.name.endsWith(".png"))
        out.push({ path, content: readFileSync(join(FIXTURE, path), "utf8") });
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
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    files,
    "sample-repo",
  ] as const);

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
  await expect(page.locator(".detail-rows", { hasText: "Glow" })).toContainText(
    "Modified in the last 14 days",
  );

  // Outline chests: strings.ts has functions, listed with their kind and line.
  await expect(page.locator(".place-btn", { hasText: /^Function upper, line 2$/ })).toHaveCount(1);

  // A chest or trap button scrolls to and highlights its line.
  await page
    .locator(".place-btn", { hasText: /^TODO, line \d+$/ })
    .first()
    .click();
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

// ---- polish: errors, loading, privacy, accessibility ----------------------------------------------

const GH_FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "tests",
  "fixtures",
  "github",
);
const ghFixture = (name: string): string => readFileSync(join(GH_FIXTURES, name), "utf8");

/** CORS headers: a page on localhost may only read a cross-origin reply (and these headers) when they are present. */
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-expose-headers": "x-ratelimit-remaining, x-ratelimit-reset",
};

/** Records every http(s) host the page (and its worker) talks to. */
function trackHosts(page: Page): Set<string> {
  const hosts = new Set<string>();
  page.context().on("request", (r) => {
    const u = new URL(r.url());
    if (u.protocol === "http:" || u.protocol === "https:") hosts.add(u.hostname);
  });
  return hosts;
}
const ALLOWED_HOSTS = ["localhost", "api.github.com", "raw.githubusercontent.com"];

async function submitRepo(page: Page, text: string): Promise<void> {
  await page.goto("/");
  await page.getByLabel("GitHub repository").fill(text);
  await page.getByRole("button", { name: "Explore" }).click();
}

async function loadFixture(page: Page, files = readFixture()): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    files,
    "sample-repo",
  ] as const);
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
}

test("a repo that does not exist shows the not-found message", async ({ page }) => {
  const hosts = trackHosts(page);
  await page.route("https://api.github.com/**", (route: Route) =>
    route.fulfill({ status: 404, headers: CORS, contentType: "application/json", body: "{}" }),
  );
  await submitRepo(page, "nope/nope");
  await expect(page.getByRole("alert")).toHaveText("Repository not found or private.");
  // The form is usable again.
  await expect(page.getByLabel("GitHub repository")).toBeEnabled();
  expect([...hosts].filter((h) => !ALLOWED_HOSTS.includes(h))).toEqual([]);
});

test("a missing branch or tag says the ref may be wrong", async ({ page }) => {
  await page.route("https://api.github.com/**", (route: Route) =>
    route.fulfill({ status: 404, headers: CORS, contentType: "application/json", body: "{}" }),
  );
  await submitRepo(page, "nope/nope@no-such-branch");
  await expect(page.getByRole("alert")).toHaveText(
    "Repository or ref not found (or the repository is private).",
  );
});

test("a spent rate limit shows the reset time and the local-clone hint", async ({ page }) => {
  await page.route("https://api.github.com/**", (route: Route) =>
    route.fulfill({
      status: 403,
      headers: {
        ...CORS,
        "x-ratelimit-remaining": "0",
        "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 600),
      },
      contentType: "application/json",
      body: "{}",
    }),
  );
  await submitRepo(page, "o/r");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Try again after");
  await expect(alert).toContainText("drop a local clone");
  await expect(alert).toContainText(/after \d{2}:\d{2},/);
});

test("a truncated tree opens the map with a dismissible banner", async ({ page }) => {
  const hosts = trackHosts(page);
  const sha = (JSON.parse(ghFixture("commit.json")) as { sha: string }).sha;
  await page.route("https://api.github.com/**", (route: Route) => {
    const url = route.request().url();
    if (url.includes("/git/trees/")) {
      return route.fulfill({
        status: 200,
        headers: CORS,
        contentType: "application/json",
        body: ghFixture("tree-truncated.json"),
      });
    }
    if (url.includes("/commits/"))
      return route.fulfill({ status: 200, headers: CORS, contentType: "text/plain", body: sha });
    return route.fulfill({
      status: 200,
      headers: CORS,
      contentType: "application/json",
      body: ghFixture("repo.json"),
    });
  });
  await submitRepo(page, "o/r");
  await expect(page.locator("canvas.map-canvas")).toBeVisible();
  const banner = page.locator(".link-notice", { hasText: "GitHub returned a partial file tree" });
  await expect(banner.locator("span")).toHaveText(
    "GitHub returned a partial file tree (the repo is very large). Some files are missing from this map.",
  );
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
  expect([...hosts].filter((h) => !ALLOWED_HOSTS.includes(h))).toEqual([]);
});

test("Cancel stops a slow GitHub load and returns to an idle home screen", async ({ page }) => {
  await page.route("https://api.github.com/**", async (route: Route) => {
    await new Promise((r) => setTimeout(r, 3000)); // does not answer in time
    await route.abort().catch(() => undefined);
  });
  await submitRepo(page, "o/r");
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeVisible();
  await expect(page.getByLabel("GitHub repository")).toBeDisabled();
  await cancel.click();
  await expect(cancel).toBeHidden();
  await expect(page.getByLabel("GitHub repository")).toBeEnabled();
  await expect(page.getByRole("alert")).toBeHidden();
});

test("? opens the help with every key, Esc closes it and focus returns to the opener", async ({
  page,
}) => {
  await loadFixture(page);
  const dialog = page.getByRole("dialog", { name: "Keyboard help" });

  await page.keyboard.press("?");
  await expect(dialog).toBeVisible();
  const keycaps = await dialog.locator("kbd").allTextContents();
  for (const key of [
    "W",
    "A",
    "S",
    "D",
    "↑",
    "↓",
    "←",
    "→",
    "Enter",
    "E",
    "Esc",
    "Backspace",
    "/",
    "+",
    "=",
    "-",
    "M",
    "L",
    "F",
    "?",
  ]) {
    expect(keycaps, `help lists ${key}`).toContain(key);
  }
  // Tab stays inside the dialog.
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest(".help-box"))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  const helpBtn = page.getByRole("button", { name: "Help (?)" });
  await helpBtn.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(helpBtn).toBeFocused();
});

test("keyboard only: Tab reaches the Places list and Enter keeps focus inside the rebuilt list", async ({
  page,
}) => {
  await loadFixture(page);
  let onPlace = false;
  for (let i = 0; i < 40 && !onPlace; i++) {
    await page.keyboard.press("Tab");
    onPlace = await page.evaluate(
      () => document.activeElement?.classList.contains("place-btn") ?? false,
    );
  }
  expect(onPlace).toBe(true);
  await page.keyboard.press("Enter"); // enters a room: the list is rebuilt
  await expect(page.locator(".breadcrumb .crumb")).toHaveCount(2);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest(".places-list")))
    .toBe(true);
});

test("high contrast: the toolbar toggle switches and remembers it; the system setting is honoured", async ({
  page,
}) => {
  await loadFixture(page);
  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-contrast", "high");
  const toggle = page.getByRole("button", { name: "High contrast" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(html).toHaveAttribute("data-contrast", "high");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(
    "rgb(0, 0, 0)",
  );
  await page.reload();
  await expect(html).toHaveAttribute("data-contrast", "high"); // remembered

  // With nothing saved, prefers-contrast: more turns it on by itself.
  await page.evaluate(() => localStorage.clear());
  await page.emulateMedia({ contrast: "more" });
  await page.reload();
  await expect(html).toHaveAttribute("data-contrast", "high");
});

test("keyboard focus draws a visible ring", async ({ page }) => {
  await loadFixture(page);
  await page.keyboard.press("Tab"); // keyboard focus makes :focus-visible match
  const ring = await page.evaluate(() => {
    const cs = getComputedStyle(document.activeElement as Element);
    return { width: parseFloat(cs.outlineWidth), style: cs.outlineStyle };
  });
  expect(ring.style).toBe("solid");
  expect(ring.width).toBeGreaterThanOrEqual(2);
});

test("code view: very long lines are clipped, and a target beyond line 5,000 says so", async ({
  page,
}) => {
  const lines = Array.from({ length: 5100 }, (_, i) => `const v${i} = ${i};`);
  lines[0] = "var m=" + "x".repeat(5000) + ";";
  lines[5049] = "// TODO: far away";
  await loadFixture(page, [{ path: "big.js", content: lines.join("\n") + "\n" }]);
  await page.locator(".place-btn", { hasText: /^Enter sample-repo \(/ }).click();
  await page.locator(".place-btn", { hasText: /^Open big\.js$/ }).click();
  await expect(page.locator(".code-line").first()).toBeVisible();
  const firstLen = await page
    .locator(".code-line .lt")
    .first()
    .evaluate((n) => (n.textContent ?? "").length);
  expect(firstLen).toBe(2001);
  await expect(page.locator(".code-line")).toHaveCount(5000);
  await page.locator(".place-btn", { hasText: /^TODO, line 5050$/ }).click();
  await expect(page.locator(".code-note")).toHaveText(
    "Line 5050 is beyond the first 5,000 lines shown.",
  );
});
