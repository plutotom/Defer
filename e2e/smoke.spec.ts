import { test, expect } from "./fixtures";
import { PopupPage } from "./pages/popup";
import { OptionsPage } from "./pages/options";

/**
 * Smoke suite — critical user journeys. Must remain fast, deterministic,
 * and free of arbitrary waits. Each test starts from a clean, isolated
 * Chromium profile (see `fixtures.ts`), so no explicit cleanup is needed.
 */

test.describe("Defer extension smoke", () => {
  test("popup → Manage all → options navigation", async ({
    context,
    extensionId,
  }) => {
    const popup = await PopupPage.open(context, extensionId);

    const [optionsTab] = await Promise.all([
      context.waitForEvent("page"),
      popup.manageAllButton.click(),
    ]);

    await optionsTab.waitForLoadState("domcontentloaded");
    expect(optionsTab.url()).toBe(
      `chrome-extension://${extensionId}/options.html`,
    );
    await expect(optionsTab.getByTestId("options-root")).toBeVisible();
    await expect(
      optionsTab.getByRole("heading", { name: "Blocked Sites" }),
    ).toBeVisible();
  });

  test("quick-add domain from popup appears in popup + options", async ({
    context,
    extensionId,
  }) => {
    const popup = await PopupPage.open(context, extensionId);
    await popup.addDomain("reddit.com");

    await expect(popup.blocklistItem("reddit.com")).toBeVisible();

    const options = await OptionsPage.open(context, extensionId);
    await expect(options.blocklistItem("reddit.com")).toBeVisible();
  });

  test("invalid input is rejected with no persisted row", async ({
    context,
    extensionId,
  }) => {
    const popup = await PopupPage.open(context, extensionId);
    await popup.addDomain("notaurl@@");

    await expect(popup.inputError).toHaveText("Invalid domain or URL");
    await expect(
      popup.page.locator('[data-testid="blocklist-item"]'),
    ).toHaveCount(0);

    const options = await OptionsPage.open(context, extensionId);
    await expect(
      options.page.locator('[data-testid="blocklist-item"]'),
    ).toHaveCount(0);
  });

  test("blocking toggle roundtrip popup ↔ options", async ({
    context,
    extensionId,
  }) => {
    const popup = await PopupPage.open(context, extensionId);

    // Default state is enabled (aria-pressed=true). Toggle off in popup.
    await expect(popup.toggleEnabled).toHaveAttribute("aria-pressed", "true");
    await popup.toggleEnabled.click();
    await expect(popup.toggleEnabled).toHaveAttribute("aria-pressed", "false");

    // Options page reflects the same state (storage watcher drives UI).
    const options = await OptionsPage.open(context, extensionId);
    await expect(options.toggleEnabled).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // Toggle back on from options, popup should also update.
    await options.toggleEnabled.click();
    await expect(options.toggleEnabled).toHaveAttribute("aria-pressed", "true");
    await expect(popup.toggleEnabled).toHaveAttribute("aria-pressed", "true");
  });

  test("delete blocked site from options reflects everywhere", async ({
    context,
    extensionId,
  }) => {
    const popup = await PopupPage.open(context, extensionId);
    await popup.addDomain("twitter.com");
    await expect(popup.blocklistItem("twitter.com")).toBeVisible();

    const options = await OptionsPage.open(context, extensionId);
    await expect(options.blocklistItem("twitter.com")).toBeVisible();

    await options.removeButtonFor("twitter.com").click();

    await expect(options.blocklistItem("twitter.com")).toHaveCount(0);
    await expect(popup.blocklistItem("twitter.com")).toHaveCount(0);
  });
});
