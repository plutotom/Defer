import type {
  PendingChangeType,
  PendingQueueItem,
  PendingQueueState,
} from '../types';

/**
 * Pure, I/O-free helpers used by the queue engine. They operate on plain
 * values so they can be tested deterministically without mocking storage,
 * alarms, or crypto APIs.
 */

export const DEFAULT_MAX_ATTEMPTS = 5;
export const DEFAULT_BASE_BACKOFF_MS = 30_000;
export const DEFAULT_MAX_BACKOFF_MS = 10 * 60_000;
export const DEFAULT_PROCESSING_STALE_MS = 60_000;

const VALID_TYPES: ReadonlySet<PendingChangeType> = new Set([
  'add',
  'remove',
  'setEnabled',
  'enableLockout',
  'disableLockout',
]);

export interface RetryPolicy {
  maxAttempts: number;
  baseBackoffMs: number;
  maxBackoffMs: number;
}

export const DEFAULT_RETRY_POLICY: RetryPolicy = {
  maxAttempts: DEFAULT_MAX_ATTEMPTS,
  baseBackoffMs: DEFAULT_BASE_BACKOFF_MS,
  maxBackoffMs: DEFAULT_MAX_BACKOFF_MS,
};

/**
 * Exponential backoff with saturation. `attemptCount` is the number of failed
 * attempts so far (1 = first failure).
 */
export function computeNextRetryAt(
  attemptCount: number,
  now: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): number {
  const exp = Math.max(0, attemptCount - 1);
  const backoff = Math.min(policy.maxBackoffMs, policy.baseBackoffMs * 2 ** exp);
  return now + backoff;
}

/**
 * Deterministic ordering for due-item selection. Earlier `scheduledFor` wins,
 * then earlier `createdAt`, then lexical `id`. Guarantees a stable drain
 * order across service-worker restarts given the same queue snapshot.
 */
export function sortDueItems(
  items: PendingQueueItem[],
  now: number,
): PendingQueueItem[] {
  return items
    .filter((it) => it.status === 'pending' && it.scheduledFor <= now)
    .sort((a, b) => {
      if (a.scheduledFor !== b.scheduledFor) return a.scheduledFor - b.scheduledFor;
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id.localeCompare(b.id);
    });
}

/**
 * Given a failing item and an error message, compute the next version of
 * that item: either a re-pending entry with an incremented attempt count and
 * a computed retry time, or a `failed` (dead-letter) entry once we exceed
 * `maxAttempts`. Does NOT mutate the input.
 */
export function applyFailureTransition(
  item: PendingQueueItem,
  errorMsg: string,
  now: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): PendingQueueItem {
  const attemptCount = item.attemptCount + 1;
  if (attemptCount >= policy.maxAttempts) {
    return {
      ...item,
      status: 'failed',
      attemptCount,
      lastError: errorMsg,
      updatedAt: now,
      processingStartedAt: undefined,
    };
  }
  const nextAt = computeNextRetryAt(attemptCount, now, policy);
  return {
    ...item,
    status: 'pending',
    attemptCount,
    lastError: errorMsg,
    updatedAt: now,
    processingStartedAt: undefined,
    scheduledFor: nextAt,
  };
}

/**
 * Scans the queue for `processing` items whose in-flight attempt has been
 * alive longer than `staleMs` and returns them requeued as `pending` without
 * consuming retry budget. Returns the new items plus the number recovered.
 */
export function applyStaleProcessingRecovery(
  items: PendingQueueItem[],
  now: number,
  staleMs: number = DEFAULT_PROCESSING_STALE_MS,
): { items: PendingQueueItem[]; recovered: PendingQueueItem[] } {
  const recovered: PendingQueueItem[] = [];
  const mapped = items.map((item) => {
    if (item.status !== 'processing') return item;
    const startedAt = item.processingStartedAt ?? item.updatedAt;
    if (now - startedAt < staleMs) return item;
    const next: PendingQueueItem = {
      ...item,
      status: 'pending',
      processingStartedAt: undefined,
      updatedAt: now,
    };
    recovered.push(next);
    return next;
  });
  return { items: mapped, recovered };
}

/**
 * Validate and convert a single legacy v1 record (the old shape persisted in
 * `sync:pendingChanges`) into a v2 queue item. Returns null if the record is
 * malformed. Does not mutate input.
 */
export function convertLegacyRecord(
  raw: unknown,
  now: number,
  version: number,
): PendingQueueItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, type, payload, scheduledFor } = raw as Record<string, unknown>;
  if (
    typeof id !== 'string' ||
    typeof type !== 'string' ||
    typeof scheduledFor !== 'number' ||
    !VALID_TYPES.has(type as PendingChangeType)
  ) {
    return null;
  }
  return {
    id,
    type: type as PendingChangeType,
    payload: payload as PendingQueueItem['payload'],
    scheduledFor,
    status: 'pending',
    attemptCount: 0,
    operationId: id,
    createdAt: now,
    updatedAt: now,
    version,
  } as PendingQueueItem;
}

/**
 * Normalize queue state read from storage. Guards against partial writes
 * that may have dropped `version` or `items`.
 */
export function normalizeQueueState(
  raw: unknown,
  version: number,
): PendingQueueState {
  if (!raw || typeof raw !== 'object') return { version, items: [] };
  const record = raw as Record<string, unknown>;
  const items = Array.isArray(record.items)
    ? (record.items as PendingQueueItem[])
    : [];
  return { version, items };
}
