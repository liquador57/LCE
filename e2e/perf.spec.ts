import { expect, test, type Page } from "@playwright/test";
import { makeSyntheticTree } from "../tests/helpers/synthTree";

// spec-explorer.md section 12, on the dev server with a synthetic 5,000-file repo. The thresholds are
// loose (CI machines and headless Chromium are slow and noisy); the measured numbers are printed so they
// can be compared with the spec's laptop targets by hand.

const files = makeSyntheticTree(5_000, "e2e-perf")
  .nodes.filter((n) => n.type === "file")
  .map((n) => ({ path: n.path, content: "x\n" }));

/** Records the time between animation frames while `work` runs; returns those gaps in ms. */
async function frameGaps(page: Page, work: () => Promise<void>): Promise<number[]> {
  await page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __stop: boolean };
    w.__gaps = [];
    w.__stop = false;
    let last = performance.now();
    const tick = (now: number) => {
      w.__gaps.push(now - last);
      last = now;
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await work();
  return page.evaluate(() => {
    const w = window as unknown as { __gaps: number[]; __stop: boolean };
    w.__stop = true;
    return w.__gaps.slice(1);
  });
}

const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length * 0.95)] ?? 0;

test("a 5,000-file repo opens quickly and pans and zooms smoothly", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/");
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  const t0 = Date.now();
  await page.evaluate((f) => window.__lceLoadFixture?.(f, "synthetic"), files);
  await page.waitForFunction(() => window.__lceExplorer !== undefined);
  const openMs = Date.now() - t0;
  const cards = await page.locator(".status-line").textContent();
  console.log(`5,000 files: explorer up in ${openMs} ms (${cards})`);
  expect(openMs).toBeLessThan(5000);

  // Through every level of detail: zoom in step by step, pan, zoom back out.
  const gaps = await frameGaps(page, async () => {
    await page.mouse.move(640, 360);
    for (let i = 0; i < 25; i++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(16);
    }
    await page.mouse.down();
    for (let i = 0; i < 30; i++) await page.mouse.move(640 + i * 10, 360 + i * 4);
    await page.mouse.up();
    for (let i = 0; i < 25; i++) {
      await page.mouse.wheel(0, 120);
      await page.waitForTimeout(16);
    }
  });
  const worst = Math.max(...gaps);
  console.log(
    `pan/zoom: ${gaps.length} frames, p95 ${p95(gaps).toFixed(1)} ms, worst ${worst.toFixed(1)} ms`,
  );
  expect(p95(gaps)).toBeLessThan(50);
});
