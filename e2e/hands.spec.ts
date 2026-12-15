import { expect, test, type Page } from "@playwright/test";
import { LM, type HandFrame, type HandSample } from "../src/hands/landmarks";
import { DEFAULT_BOX } from "../src/hands/mapping";
import { makeHand, sequence, type PoseName } from "../tests/helpers/handPose";
import { readFixture } from "./fixture";

// Hand gestures driving the explorer, without a camera: synthetic landmark frames (tests/helpers/handPose.ts)
// go through window.__lceInjectHands, the same path tracker results take (spec-explorer.md section 14).

const SIZE = 0.12;
const VIEW = { w: 1280, h: 720 }; // playwright.config.ts viewport

/** A hand whose INDEX FINGERTIP (in its pointing pose) lands on viewport point (sx, sy). */
function handAt(
  pose: PoseName,
  sx: number,
  sy: number,
  handedness: "Left" | "Right" = "Right",
): HandSample {
  const b = DEFAULT_BOX;
  // Inverse of mapping.ts toScreen (mirrored x).
  const u = b.x0 + (1 - sx / VIEW.w) * (b.x1 - b.x0);
  const v = b.y0 + (sy / VIEW.h) * (b.y1 - b.y0);
  const ref = makeHand("point", { cx: 0, cy: 0, size: SIZE, handedness });
  const tip = ref.landmarks[LM.INDEX_TIP]!;
  return makeHand(pose, { cx: u - tip.x, cy: v - tip.y, size: SIZE, handedness });
}

/** A clock shared by every injection in a test: gesture timing needs strictly increasing times. */
function clock() {
  let now = 1000;
  return {
    /** Frames at 30 fps over keyframes given relative to now; advances the clock past them. */
    frames(keys: { dt: number; hands: HandSample[] }[]): HandFrame[] {
      const f = sequence(
        30,
        keys.map((k) => ({ t: now + k.dt, hands: k.hands })),
      );
      now = (f.at(-1)?.t ?? now) + 34;
      return f;
    },
    gap(ms: number): HandFrame[] {
      now += ms;
      return [{ t: now, hands: [], aspect: 4 / 3 }];
    },
  };
}

async function inject(page: Page, frames: HandFrame[]): Promise<void> {
  await page.evaluate((f) => window.__lceInjectHands?.(f), frames);
}

async function load(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => typeof window.__lceLoadFixture === "function");
  await page.evaluate(([f, name]) => window.__lceLoadFixture?.(f as never, name as string), [
    readFixture(),
    "sample-repo",
  ] as const);
  await page.waitForFunction(() => window.__lceInjectHands !== undefined);
  // Close the side lists so they do not cover the cards the hand aims at.
  await page.locator(".places-toggle").click();
}

const centre = async (page: Page, id: string) => {
  const r = await page.evaluate((i) => window.__lceExplorer!.cardRect(i), id);
  if (!r) throw new Error(id);
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
};
const state = (page: Page) => page.evaluate(() => window.__lceExplorer!.state());

/** Point at (x, y) for 300 ms, then pinch quickly and let go. */
function pinchTap(c: ReturnType<typeof clock>, x: number, y: number): HandFrame[] {
  return c.frames([
    { dt: 0, hands: [handAt("point", x, y)] },
    { dt: 300, hands: [handAt("point", x, y)] },
    { dt: 366, hands: [handAt("pinch", x, y)] },
    { dt: 500, hands: [handAt("pinch", x, y)] },
    { dt: 533, hands: [handAt("point", x, y)] },
    { dt: 700, hands: [handAt("point", x, y)] },
  ]);
}

test("pointing shows the hand cursor over a card, with a hint", async ({ page }) => {
  await load(page);
  const c = clock();
  const p = await centre(page, "docs");
  await inject(
    page,
    c.frames([
      { dt: 0, hands: [handAt("point", p.x, p.y)] },
      { dt: 300, hands: [handAt("point", p.x, p.y)] },
    ]),
  );
  const cursor = page.locator(".hand-cursor");
  await expect(cursor).toBeVisible();
  await expect(cursor).toHaveAttribute("data-mode", "point");
  expect((await state(page)).hovered).toBe("docs");
  await expect(page.locator(".hand-hint")).toHaveText(/Pinch to select/);
});

test("pinch selects a card; a second pinch opens its files; an open palm goes back", async ({
  page,
}) => {
  await load(page);
  const c = clock();
  const p = await centre(page, "docs");
  await inject(page, pinchTap(c, p.x, p.y));
  expect((await state(page)).selected).toBe("docs");
  await inject(page, pinchTap(c, p.x, p.y));
  await expect.poll(async () => (await state(page)).sheet).toBe("docs");
  await expect(page.locator(".file-chip")).toHaveCount(4);

  await inject(
    page,
    c.frames([
      { dt: 0, hands: [handAt("openPalm", p.x, p.y)] },
      { dt: 600, hands: [handAt("openPalm", p.x, p.y)] },
    ]),
  );
  expect((await state(page)).sheet).toBeNull();
  expect((await state(page)).selected).toBe("docs"); // one step back only
});

test("a pinch tap on a toolbar button presses it", async ({ page }) => {
  await load(page);
  const c = clock();
  const box = await page.getByRole("button", { name: "Types" }).boundingBox();
  if (!box) throw new Error("no Types button");
  const legend = page.locator(".legend");
  const before = await legend.isVisible();
  await inject(page, pinchTap(c, box.x + box.width / 2, box.y + box.height / 2));
  await expect(legend).toBeVisible({ visible: !before });
});

test("pinch and move drags the map", async ({ page }) => {
  await load(page);
  const c = clock();
  const before = await page.evaluate(() => window.__lceExplorer!.camera());
  await inject(
    page,
    c.frames([
      { dt: 0, hands: [handAt("point", 640, 500)] },
      { dt: 300, hands: [handAt("point", 640, 500)] },
      { dt: 366, hands: [handAt("pinch", 640, 500)] },
      { dt: 466, hands: [handAt("pinch", 640, 500)] },
      { dt: 866, hands: [handAt("pinch", 840, 540)] },
      { dt: 900, hands: [handAt("point", 840, 540)] },
    ]),
  );
  const after = await page.evaluate(() => window.__lceExplorer!.camera());
  expect(after.x).toBeLessThan(before.x); // the content followed the hand to the right
  expect((await state(page)).selected).toBeNull(); // a drag is not a tap
});

test("two pinching hands spreading apart zoom in", async ({ page }) => {
  await load(page);
  const c = clock();
  const z0 = (await page.evaluate(() => window.__lceExplorer!.camera())).zoom;
  await inject(
    page,
    c.frames([
      { dt: 0, hands: [handAt("pinch", 700, 400, "Right"), handAt("pinch", 580, 400, "Left")] },
      { dt: 600, hands: [handAt("pinch", 900, 400, "Right"), handAt("pinch", 380, 400, "Left")] },
    ]),
  );
  const z1 = (await page.evaluate(() => window.__lceExplorer!.camera())).zoom;
  expect(z1).toBeGreaterThan(z0 * 2);
});

test("when the hand leaves, the cursor goes away after a moment", async ({ page }) => {
  await load(page);
  const c = clock();
  await inject(
    page,
    c.frames([
      { dt: 0, hands: [handAt("point", 600, 400)] },
      { dt: 200, hands: [handAt("point", 600, 400)] },
    ]),
  );
  await expect(page.locator(".hand-cursor")).toBeVisible();
  await inject(page, c.gap(200));
  await expect(page.locator(".hand-cursor")).toBeVisible(); // a short gap keeps it
  await inject(page, c.gap(200));
  await expect(page.locator(".hand-cursor")).toBeHidden();
  await expect(page.locator(".hand-hint")).toHaveText(/Raise your hand/);
});
