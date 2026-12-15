import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive the real app in Chromium. Most run against the Vite dev server (port 5180, which
// keeps clear of the everyday dev server on 5173). The snapshot test needs the PRODUCTION build (the dev
// server has no single-file bundle to export), so it runs against `vite preview` of a fresh build on 5181.
// Headless Chromium has no GPU: SwiftShader (a software GPU) gives the 3D view its WebGL.
const desktop = {
  ...devices["Desktop Chrome"],
  viewport: { width: 1280, height: 720 },
  launchOptions: { args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"] },
};

export default defineConfig({
  testDir: "e2e",
  // Screenshots we want to keep (they are committed) go in e2e/__screens__; Playwright's own output does not.
  outputDir: "test-results",
  timeout: 60_000,
  reporter: "list",
  use: { ...desktop },
  projects: [
    {
      name: "chromium",
      testIgnore: ["snapshot.spec.ts", "camera.spec.ts"],
      use: { browserName: "chromium", baseURL: "http://localhost:5180" },
    },
    {
      name: "snapshot",
      testMatch: "snapshot.spec.ts",
      use: { browserName: "chromium", baseURL: "http://localhost:5181" },
    },
    // The camera tests use the PRODUCTION build too (the real CSP and the real hand pack) and Chromium's
    // fake camera: a generated test pattern, accepted without a permission prompt. No real webcam is used.
    {
      name: "camera",
      testMatch: "camera.spec.ts",
      use: {
        browserName: "chromium",
        baseURL: "http://localhost:5181",
        permissions: ["camera"],
        launchOptions: {
          args: [
            ...desktop.launchOptions.args,
            "--use-fake-device-for-media-stream",
            "--use-fake-ui-for-media-stream",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: "npm run dev -- --port 5180 --strictPort",
      url: "http://localhost:5180",
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: "npm run build && npm run preview -- --port 5181 --strictPort",
      url: "http://localhost:5181",
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
