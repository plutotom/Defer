import { storage } from 'wxt/utils/storage';
import type { BlockedSite, LockoutSettings, PendingChange } from '../types';

export const blocklistStorage = storage.defineItem<BlockedSite[]>('sync:blocklist', { defaultValue: [] });
export const enabledStorage = storage.defineItem<boolean>('sync:enabled', { defaultValue: true });
export const lockoutStorage = storage.defineItem<LockoutSettings>('sync:lockout', { defaultValue: { enabled: false, delayMinutes: 20 } });
export const pendingChangesStorage = storage.defineItem<PendingChange[]>('sync:pendingChanges', { defaultValue: [] });
export const ruleIdMapStorage = storage.defineItem<Record<string, number>>('local:ruleIdMap', { defaultValue: {} });
export const installedAtStorage = storage.defineItem<number>('local:installedAt', { defaultValue: 0 });
