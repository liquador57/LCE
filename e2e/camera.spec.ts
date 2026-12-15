import { expect, test, type Page } from "@playwright/test";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Production build + Chromium's fake camera (see playwright.config.ts, project "camera").
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "sample-repo");

declare global {
  interface Window {
    /** Every stream getUserMedia returned (recorded by the init script below). */
    __streams?: MediaStream[];
  }
}

type Watch = { requests: string[]; problems: string[] };

/** Opens the fixture through the real folder input, recording requests and CSP or page errors. */
async function open(page: Page): Promise<Watch> {
  const w: Watch = { requests: [], problems: [] };
  page.on("request", (r) => w.requests.push(r.url()));
  page.on("pageerror", (e) => w.problems.push(e.message));
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to/i.test(m.text())) w.problems.push(m.text());
  });
  await page.addInitScript(() => {
    const md = navigator.mediaDevices;
    const original = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      const s = await original(c);
      (window.__streams ??= []).push(s);
      return s;
    };
  });
  await page.goto("/");
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(page.locator("canvas.map-canvas").first()).toBeVisible();
  return w;
}

const controls = (page: Page) => page.locator(".hands-controls");
const allTracksEnded = (page: Page) =>
  page.evaluate(() =>
    (window.__streams ?? []).every((s) => s.getTracks().every((t) => t.readyState === "ended")),
  );

test("the camera is off until the button is pressed; nothing is downloaded before", async ({
  page,
}) => {
  const w = await open(page);
  await expect(controls(page)).toHaveAttribute("data-status", "off");
  await expect(page.getByRole("button", { name: "Turn on camera" })).toBeVisible();
  await expect(page.locator(".camera-pill")).toBeHidden();
  expect(w.requests.filter((u) => u.includes("/hands/"))).toEqual([]);
  expect(await page.evaluate(() => (window.__streams ?? []).length)).toBe(0);
});

test("turning the camera on tracks under the production CSP, from our own origin only", async ({
  page,
  baseURL,
}) => {
  const w = await open(page);
  const before = w.requests.length;
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  await expect(page.locator(".camera-pill")).toHaveText("Camera on");
  await expect(page.getByRole("button", { name: "Turn off" })).toBeVisible();
  await expect(page.locator(".hands-preview video")).toBeVisible();

  const after = w.requests.slice(before);
  const origin = new URL(baseURL ?? "").origin;
  expect(after.length).toBeGreaterThan(0);
  for (const url of after) {
    // The tracker starts from a blob: URL of our own origin (so the page's CSP applies to it).
    if (url.startsWith("blob:")) {
      expect(url.startsWith(`blob:${origin}/`)).toBe(true);
      continue;
    }
    expect(new URL(url).origin).toBe(origin);
    expect(new URL(url).pathname).toContain("/hands/");
    expect(new URL(url).search).toBe("");
  }
  expect(after.some((u) => u.endsWith("/hands/hand_landmarker.task"))).toBe(true);
  expect(after.some((u) => u.endsWith("/hands/wasm/vision_wasm_internal.wasm"))).toBe(true);
  expect(w.problems).toEqual([]);
});

test("Turn off stops every camera track and removes the indicator", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "off");
  await expect(page.locator(".camera-pill")).toBeHidden();
  await expect(page.locator(".hands-preview")).toBeHidden();
  expect(await allTracksEnded(page)).toBe(true);
});

test("hiding the page turns the camera off; it stays off until pressed again", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(controls(page)).toHaveAttribute("data-status", "off");
  expect(await allTracksEnded(page)).toBe(true);
  await expect(page.getByRole("button", { name: "Turn on camera" })).toBeVisible();
});

test("the CSP really governs the tracker: without 'wasm-unsafe-eval' it cannot start", async ({
  page,
}) => {
  // Serve index.html with the policy minus that one source; everything else is the real build.
  await page.route(
    (url) => url.pathname === "/" || url.pathname.endsWith("/index.html"),
    async (route) => {
      const res = await route.fetch();
      const body = (await res.text()).replace(
        / &#39;wasm-unsafe-eval&#39;| 'wasm-unsafe-eval'/,
        "",
      );
      expect(body).not.toContain("wasm-unsafe-eval");
      await route.fulfill({ response: res, body });
    },
  );
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "error", { timeout: 45_000 });
  await expect(page.locator(".status, [role=status]").first()).toBeAttached();
  expect(await allTracksEnded(page)).toBe(true); // a failed start leaves the camera off
});

test("reports which delegate the tracker uses", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  const delegate = await controls(page).getAttribute("data-delegate");
  expect(["GPU", "CPU"]).toContain(delegate);
  test.info().annotations.push({ type: "delegate", description: delegate ?? "" });
  console.log(`hand tracker delegate in headless Chromium: ${delegate}`);
});

test("tracking stores nothing: storage and the address bar are unchanged after a few seconds", async ({
  page,
}) => {
  await open(page);
  const snap = () =>
    page.evaluate(() => ({
      local: Object.keys(localStorage)
        .sort()
        .map((k) => `${k}=${localStorage.getItem(k)}`),
      session: Object.keys(sessionStorage).length,
      hash: location.hash,
    }));
  const before = await snap();
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  await page.waitForTimeout(3000);
  const after = await snap();
  expect(after).toEqual(before);
  const dbs = await page.evaluate(async () => (await indexedDB.databases()).length);
  expect(dbs).toBe(0);
});

test("a refused camera says so plainly and leaves mouse and keyboard working", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () =>
      Promise.reject(new DOMException("Permission denied", "NotAllowedError"));
  });
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "error");
  await expect(page.locator(".status-line")).toHaveText(/^Camera blocked\./);
  await expect(page.getByRole("button", { name: "Turn on camera" })).toBeEnabled();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".details .details-title")).toHaveText("sample-repo");
});

test("reloading the page starts with the camera off", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "Turn on camera" }).click();
  await expect(controls(page)).toHaveAttribute("data-status", "tracking", { timeout: 45_000 });
  await page.reload();
  await page.locator('input[type="file"]').setInputFiles(FIXTURE);
  await expect(controls(page)).toHaveAttribute("data-status", "off");
  expect(await page.evaluate(() => (window.__streams ?? []).length)).toBe(0);
});
