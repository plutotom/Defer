import type { BrowserContext, Page } from "@playwright/test";

/**
 * Page object for the extension popup. The popup is rendered from
 * `popup.html` inside the extension; opening it as a full tab gives us a
 * controllable `Page` for assertions and interactions.
 */
export class PopupPage {
  constructor(public readonly page: Page) {}

  static async open(
    context: BrowserContext,
    extensionId: string,
  ): Promise<PopupPage> {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/popup.html`);
    await page.getByTestId("popup-root").waitFor();
    return new PopupPage(page);
  }

  get domainInput() {
    return this.page.getByTestId("domain-input");
  }

  get addButton() {
    return this.page.getByTestId("add-button");
  }

  get inputError() {
    return this.page.getByTestId("input-error");
  }

  get toggleEnabled() {
    return this.page.getByTestId("toggle-enabled");
  }

  get toggleLockout() {
    return this.page.getByTestId("toggle-lockout");
  }

  get manageAllButton() {
    return this.page.getByTestId("manage-all");
  }

  blocklistItem(domain: string) {
    return this.page.locator(
      `[data-testid="blocklist-item"][data-domain="${domain}"]`,
    );
  }

  async addDomain(domain: string) {
    await this.domainInput.fill(domain);
    await this.addButton.click();
  }
}
