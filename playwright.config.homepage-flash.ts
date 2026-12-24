import { defineConfig } from "@playwright/test";

// Run against the already started managed test frontend; all business APIs are intercepted.
const baseURL = process.env.HSD_HOMEPAGE_TEST_URL ?? "https://localhost:3443";
if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname)) {
  throw new Error("Homepage flash browser tests require a local frontend");
}

export default defineConfig({
  testDir: "./tests/managed",
  testMatch: "homepage-flash.spec.ts",
  timeout: 60_000,
  workers: 1,
  reporter: "list",
  use: { baseURL, channel: process.env.HSD_E2E_BROWSER_CHANNEL, viewport: { width: 1440, height: 1000 }, screenshot: "only-on-failure", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
