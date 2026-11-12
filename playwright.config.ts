import { defineConfig, devices } from "@playwright/test";

// End-to-end tests drive the real app in Chromium against the Vite dev server.
// Port 5180 keeps clear of the everyday dev server (5173).
export default defineConfig({
  testDir: "e2e",
  // Screenshots we want to keep (they are committed) go in e2e/__screens__; Playwright's own output does not.
  outputDir: "test-results",
  timeout: 60_000,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5180",
    ...devices["Desktop Chrome"],
    viewport: { width: 1280, height: 720 },
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "npm run dev -- --port 5180 --strictPort",
    url: "http://localhost:5180",
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
