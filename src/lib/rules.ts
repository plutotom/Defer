import { blocklistStorage, enabledStorage, ruleIdMapStorage } from './storage';

export async function rebuildRules(): Promise<void> {
  const [blocklist, enabled, ruleIdMap] = await Promise.all([
    blocklistStorage.getValue(),
    enabledStorage.getValue(),
    ruleIdMapStorage.getValue(),
  ]);

  const existingRules = await browser.declarativeNetRequest.getDynamicRules();
  const removeIds = existingRules.map(r => r.id);

  if (!enabled || blocklist.length === 0) {
    await browser.declarativeNetRequest.updateDynamicRules({ removeRuleIds: removeIds, addRules: [] });
    return;
  }

  const newRuleIdMap: Record<string, number> = { ...ruleIdMap };
  const usedIds = new Set(Object.values(newRuleIdMap));

  const addRules = blocklist.map((site) => {
    if (!newRuleIdMap[site.id]) {
      let newId = Math.max(0, ...Object.values(newRuleIdMap)) + 1;
      while (usedIds.has(newId)) newId++;
      newRuleIdMap[site.id] = newId;
      usedIds.add(newId);
    }
    return {
      id: newRuleIdMap[site.id],
      priority: 1,
      action: {
        type: 'redirect' as const,
        // Important: don't include the blocked domain in the redirect URL.
        // Some urlFilters can match on URL substrings (including query params), which
        // would cause the redirect target (`blocked.html?...`) to re-trigger the rule.
        redirect: { extensionPath: '/blocked.html' },
      },
      condition: {
        ...(site.regexFilter
          ? { regexFilter: site.regexFilter }
          : { urlFilter: site.urlFilter ?? `||${site.url}` }),
        resourceTypes: ['main_frame' as const],
      },
    };
  });

  await browser.declarativeNetRequest.updateDynamicRules({ removeRuleIds: removeIds, addRules });
  await ruleIdMapStorage.setValue(newRuleIdMap);
}
