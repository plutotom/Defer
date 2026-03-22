import { defineBackground } from 'wxt/utils/define-background';
import { installedAtStorage, blocklistStorage, enabledStorage, pendingChangesStorage } from '../lib/storage';
import { rebuildRules } from '../lib/rules';
import { applyPendingChange } from '../lib/lockout';

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(async () => {
    const installedAt = await installedAtStorage.getValue();
    if (!installedAt) await installedAtStorage.setValue(Date.now());
    await rebuildRules();
  });

  blocklistStorage.watch(() => rebuildRules());
  enabledStorage.watch(() => rebuildRules());

  browser.alarms.onAlarm.addListener(async (alarm) => {
    const pending = await pendingChangesStorage.getValue();
    const change = pending.find(c => c.alarmName === alarm.name);
    if (!change) return;
    await applyPendingChange(change);
    await pendingChangesStorage.setValue(pending.filter(c => c.alarmName !== alarm.name));
  });
});
