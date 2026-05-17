export interface BlockedSite {
  id: string;
  /** Display key, e.g. "reddit.com" or "youtube.com/" */
  url: string;
  /** Domain-wide block (declarativeNetRequest urlFilter) */
  urlFilter?: string;
  /** Path-specific block (declarativeNetRequest regexFilter) */
  regexFilter?: string;
  /** Normalized path when blocking a route, e.g. "/" or "/r/popular" */
  path?: string;
  addedAt: number;
  label?: string;
}

export interface LockoutSettings {
  enabled: boolean;
  delayMinutes: number;
}

/**
 * Discriminated union of queued operation kinds, with typed payload per type.
 * `id` and `scheduledFor` are set by the queue engine at enqueue time.
 */
export type PendingChange =
  | { id: string; type: 'add'; payload: BlockedSite; scheduledFor: number }
  | { id: string; type: 'remove'; payload: { siteId: string }; scheduledFor: number }
  | { id: string; type: 'setEnabled'; payload: { enabled: boolean }; scheduledFor: number }
  | { id: string; type: 'enableLockout'; payload: null; scheduledFor: number }
  | { id: string; type: 'disableLockout'; payload: null; scheduledFor: number };

export type PendingChangeType = PendingChange['type'];

/**
 * Callers hand this to the queue; the engine assigns id/scheduledFor.
 */
export type PendingChangeInput =
  | { type: 'add'; payload: BlockedSite }
  | { type: 'remove'; payload: { siteId: string } }
  | { type: 'setEnabled'; payload: { enabled: boolean } }
  | { type: 'enableLockout'; payload: null }
  | { type: 'disableLockout'; payload: null };

export type PendingQueueItemStatus = 'pending' | 'processing' | 'failed';

/**
 * Durable lifecycle record for a queued change. Items in `pending` or `processing`
 * are actively worked; `failed` items are retained for observability/manual action
 * but excluded from normal drains.
 */
export type PendingQueueItem = PendingChange & {
  status: PendingQueueItemStatus;
  attemptCount: number;
  lastError?: string;
  operationId: string;
  createdAt: number;
  updatedAt: number;
  processingStartedAt?: number;
  version: number;
};

export interface PendingQueueState {
  version: number;
  items: PendingQueueItem[];
}
