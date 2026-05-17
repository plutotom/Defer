import { test as base, chromium, type BrowserContext, type Worker } from "@playwright/test";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";

/**
 * Fixtures for loading the built WXT extension into a persistent Chromium
 * context, following the official WXT + Playwright pattern:
 *  - https://wxt.dev/guide/essentials/e2e-testing
 *  - https://playwright.dev/docs/chrome-extensions
 *
 * The extension path is always the built output at `.output/chrome-mv3`.
 * The extension ID is derived at runtime from the MV3 service worker URL.
 */

export const EXTENSION_PATH = path.resolve(
  process.cwd(),
  ".output/chrome-mv3",
);

type ExtensionFixtures = {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
};

export const test = base.extend<ExtensionFixtures>({
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    if (!fs.existsSync(EXTENSION_PATH)) {
      throw new Error(
        `Extension build not found at ${EXTENSION_PATH}.\n` +
          `Run \`pnpm build\` before running the E2E tests.`,
      );
    }

    // Each worker gets an isolated Chrome user-data-dir so extension storage
    // (chrome.storage.local) does not leak between tests.
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "defer-e2e-profile-"),
    );

    const context = await chromium.launchPersistentContext(userDataDir, {
      headless: false,
      channel: "chromium",
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        "--no-first-run",
        "--no-default-browser-check",
      ],
    });

    await use(context);
    await context.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // best-effort cleanup
    }
  },

  serviceWorker: async ({ context }, use) => {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent("serviceworker");
    await use(sw);
  },

  extensionId: async ({ serviceWorker }, use) => {
    // service worker URL looks like chrome-extension://<id>/background.js
    // IDs are 32 chars from [a-p0-5] (hex nibbles mapped for unpacked extensions).
    const url = serviceWorker.url();
    const extensionId = new URL(url).hostname;
    if (!/^[a-p0-5]{32}$/.test(extensionId)) {
      throw new Error(`Could not parse extension id from ${url}`);
    }
    await use(extensionId);
  },
});

export const expect = test.expect;
