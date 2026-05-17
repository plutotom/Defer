import { blocklistStorage, enabledStorage } from './storage';
import { findPathBlockMatch } from './pathMatch';

let blockedPageUrl: string;

function getBlockedPageUrl(): string {
  if (!blockedPageUrl) {
    blockedPageUrl = browser.runtime.getURL('/blocked.html');
  }
  return blockedPageUrl;
}

/**
 * Enforces path-specific blocks on SPA navigations (pushState / replaceState).
 * Full page loads are handled by declarativeNetRequest; tabs.onUpdated covers
 * client-side URL changes that never hit main_frame DNR rules.
 */
export async function maybeBlockTabUrl(tabId: number, url: string): Promise<void> {
  const blockedPrefix = getBlockedPageUrl();
  if (url.startsWith(blockedPrefix)) return;

  const [blocklist, enabled] = await Promise.all([
    blocklistStorage.getValue(),
    enabledStorage.getValue(),
  ]);
  if (!enabled) return;

  const match = findPathBlockMatch(url, blocklist);
  if (!match) return;

  const blockedUrl = `${blockedPrefix}?site=${encodeURIComponent(match.url)}`;
  try {
    await browser.tabs.update(tabId, { url: blockedUrl });
  } catch {
    // Tab may have closed between the URL change and our redirect.
  }
}

export function initPathBlockListeners(): void {
  browser.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (!changeInfo.url) return;
    void maybeBlockTabUrl(tabId, changeInfo.url);
  });
}
