import { storage } from 'wxt/utils/storage';
import type {
  BlockedSite,
  LockoutSettings,
  PendingQueueState,
} from '../types';

export const PENDING_QUEUE_STORAGE_VERSION = 2;

export const blocklistStorage = storage.defineItem<BlockedSite[]>('sync:blocklist', { defaultValue: [] });
export const enabledStorage = storage.defineItem<boolean>('sync:enabled', { defaultValue: true });
export const lockoutStorage = storage.defineItem<LockoutSettings>('sync:lockout', { defaultValue: { enabled: false, delayMinutes: 20 } });

/**
 * Local-only source of truth for queued pending changes. Using `local:` keeps
 * retries/drains independent of sync quota/latency and prevents cross-device
 * propagation of in-flight lifecycle state. Only `src/lib/pendingQueue.ts`
 * should mutate this value.
 */
export const pendingQueueStorage = storage.defineItem<PendingQueueState>(
  'local:pendingQueue',
  { defaultValue: { version: PENDING_QUEUE_STORAGE_VERSION, items: [] } },
);

/**
 * Legacy queue storage (pre-v2). Kept for one-time migration only; do not
 * read or write it outside the queue migration path.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const legacyPendingChangesStorage = storage.defineItem<any[]>(
  'sync:pendingChanges',
  { defaultValue: [] },
);

export const ruleIdMapStorage = storage.defineItem<Record<string, number>>('local:ruleIdMap', { defaultValue: {} });
export const installedAtStorage = storage.defineItem<number>('local:installedAt', { defaultValue: 0 });
