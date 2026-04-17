import { defineConfig } from "@playwright/test";

/**
 * Playwright config for WXT extension E2E tests.
 *
 * Canonical references:
 *  - https://wxt.dev/guide/essentials/e2e-testing
 *  - https://github.com/wxt-dev/examples/tree/main/examples/playwright-e2e-testing
 *  - https://playwright.dev/docs/chrome-extensions
 *
 * IMPORTANT: These tests always run against the built output at
 * `.output/chrome-mv3`. You must run `pnpm build` before `pnpm e2e`.
 */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : 1,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ["github"]]
    : [["list"], ["html", { open: "never" }]],
  timeout: 30_000,
  expect: {
    timeout: 5_000,
  },
  use: {
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
});
