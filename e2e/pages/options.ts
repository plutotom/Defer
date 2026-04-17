import type { BrowserContext, Page } from "@playwright/test";

/**
 * Page object for the extension options page.
 */
export class OptionsPage {
  constructor(public readonly page: Page) {}

  static async open(
    context: BrowserContext,
    extensionId: string,
  ): Promise<OptionsPage> {
    const page = await context.newPage();
    await page.goto(`chrome-extension://${extensionId}/options.html`);
    await page.getByTestId("options-root").waitFor();
    return new OptionsPage(page);
  }

  get domainInput() {
    return this.page.getByTestId("domain-input");
  }

  get addButton() {
    return this.page.getByTestId("add-button");
  }

  get addError() {
    return this.page.getByTestId("add-error");
  }

  get toggleEnabled() {
    return this.page.getByTestId("toggle-enabled");
  }

  get toggleLockout() {
    return this.page.getByTestId("toggle-lockout");
  }

  blocklistItem(domain: string) {
    return this.page.locator(
      `[data-testid="blocklist-item"][data-domain="${domain}"]`,
    );
  }

  removeButtonFor(domain: string) {
    return this.blocklistItem(domain).getByTestId("remove-button");
  }

  async addDomain(domain: string) {
    await this.domainInput.fill(domain);
    await this.addButton.click();
  }
}
