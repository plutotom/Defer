import { lockoutStorage, pendingChangesStorage, blocklistStorage, enabledStorage } from './storage';
import type { PendingChange, BlockedSite } from '../types';
import { rebuildRules } from './rules';

export async function applyChange(change: Omit<PendingChange, 'id' | 'alarmName' | 'scheduledFor'>): Promise<void> {
  console.log('[Defer] applyChange called', change.type, change.payload);
  if (change.type === 'add') {
    const site = change.payload as BlockedSite;
    const blocklist = await blocklistStorage.getValue();
    if (!blocklist.find(s => s.url === site.url)) {
      await blocklistStorage.setValue([...blocklist, site]);
      console.log('[Defer] applyChange: added site', site.url);
    }
  } else if (change.type === 'remove') {
    const { siteId } = change.payload as { siteId: string };
    const blocklist = await blocklistStorage.getValue();
    await blocklistStorage.setValue(blocklist.filter(s => s.id !== siteId));
    console.log('[Defer] applyChange: removed site', siteId);
  } else if (change.type === 'setEnabled') {
    const { enabled } = change.payload as { enabled: boolean };
    await enabledStorage.setValue(enabled);
    console.log('[Defer] applyChange: setEnabled', enabled);
  } else if (change.type === 'enableLockout') {
    const lockout = await lockoutStorage.getValue();
    await lockoutStorage.setValue({ ...lockout, enabled: true });
    console.log('[Defer] applyChange: lockout enabled, delay =', lockout.delayMinutes, 'min');
  } else if (change.type === 'disableLockout') {
    const lockout = await lockoutStorage.getValue();
    await lockoutStorage.setValue({ ...lockout, enabled: false });
    console.log('[Defer] applyChange: lockout disabled');
  }
  await rebuildRules();
}

export async function requestChange(
  change: Omit<PendingChange, 'id' | 'alarmName' | 'scheduledFor'>
): Promise<'applied' | 'queued'> {
  const lockout = await lockoutStorage.getValue();
  console.log('[Defer] requestChange', change.type, '— lockout.enabled:', lockout.enabled);

  // enableLockout and add always apply immediately — lockout only delays removals/disabling
  if (!lockout.enabled || change.type === 'enableLockout' || change.type === 'add') {
    await applyChange(change);
    return 'applied';
  }

  const id = crypto.randomUUID();
  const alarmName = `pending-${id}`;
  const scheduledFor = Date.now() + lockout.delayMinutes * 60 * 1000;

  const pendingChange: PendingChange = { id, alarmName, scheduledFor, ...change };
  const pending = await pendingChangesStorage.getValue();
  await pendingChangesStorage.setValue([...pending, pendingChange]);
  await browser.alarms.create(alarmName, { when: scheduledFor });

  return 'queued';
}

export async function cancelPendingChange(changeId: string): Promise<void> {
  const pending = await pendingChangesStorage.getValue();
  const change = pending.find(c => c.id === changeId);
  if (!change) return;
  await browser.alarms.clear(change.alarmName);
  await pendingChangesStorage.setValue(pending.filter(c => c.id !== changeId));
}

export async function applyPendingChange(change: PendingChange): Promise<void> {
  await applyChange({ type: change.type, payload: change.payload });
}
