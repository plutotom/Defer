import {
  blocklistStorage,
  enabledStorage,
  legacyPendingChangesStorage,
  lockoutStorage,
  pendingQueueStorage,
  PENDING_QUEUE_STORAGE_VERSION,
} from './storage';
import type {
  PendingChange,
  PendingChangeInput,
  PendingQueueItem,
  PendingQueueState,
} from '../types';
import {
  applyFailureTransition,
  applyStaleProcessingRecovery,
  convertLegacyRecord,
  DEFAULT_BASE_BACKOFF_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_BACKOFF_MS,
  DEFAULT_PROCESSING_STALE_MS,
  normalizeQueueState,
  sortDueItems,
} from './pendingQueue.internal';

/**
 * Queue engine for deferred (lockout) operations. This module is the sole
 * owner of queue storage AND the queue alarm — no other module should call
 * `pendingQueueStorage.setValue(...)` or `browser.alarms.create(...)` with
 * the queue alarm name.
 *
 * Core invariants:
 *   - storage is source of truth; the alarm is a wake-up hint only
 *   - at most one in-memory drain is active per service-worker instance
 *   - every item has a durable lifecycle state (`pending` / `processing` / `failed`)
 *   - apply is idempotent (defined against desired end state)
 *   - a drain reports whether rule-affecting state changed; caller rebuilds at
 *     most once per batch
 */

export const QUEUE_ALARM_NAME = 'pending-queue-tick';

// Module-private policy constants. Retry/backoff constants live in
// `./pendingQueue.internal.ts` so they are unit-testable; these govern the
// outer alarm/drain loop.
const RETRY_POLICY = {
  maxAttempts: DEFAULT_MAX_ATTEMPTS,
  baseBackoffMs: DEFAULT_BASE_BACKOFF_MS,
  maxBackoffMs: DEFAULT_MAX_BACKOFF_MS,
};
const MAX_ITEMS_PER_DRAIN = 50;
const MIN_ALARM_DELAY_MS = 1_000;
const ALARM_RESET_THRESHOLD_MS = 500;

// Serializes drain execution within a single service-worker instance. Multiple
// concurrent callers (alarm + startup + enqueue) share the same in-flight
// drain promise, so no duplicate apply passes occur.
let drainInFlight: Promise<{ dirty: boolean }> | null = null;
let migrationInFlight: Promise<void> | null = null;

// Counter gating watcher-driven rebuilds. While > 0, storage watchers in the
// background should not trigger rebuilds because the queue will drive the
// single rebuild per batch.
let watcherSuppressionDepth = 0;

export function isQueueWriteActive(): boolean {
  return watcherSuppressionDepth > 0;
}

async function withWatcherSuppression<T>(fn: () => Promise<T>): Promise<T> {
  watcherSuppressionDepth++;
  try {
    return await fn();
  } finally {
    watcherSuppressionDepth--;
  }
}

function logInfo(event: string, fields: Record<string, unknown> = {}): void {
  console.log('[Defer][queue]', event, fields);
}

function logWarn(event: string, fields: Record<string, unknown> = {}): void {
  console.warn('[Defer][queue]', event, fields);
}

function logError(event: string, fields: Record<string, unknown> = {}): void {
  console.error('[Defer][queue]', event, fields);
}

async function readState(): Promise<PendingQueueState> {
  const state = await pendingQueueStorage.getValue();
  return normalizeQueueState(state, PENDING_QUEUE_STORAGE_VERSION);
}

async function writeItems(items: PendingQueueItem[]): Promise<void> {
  await withWatcherSuppression(() =>
    pendingQueueStorage.setValue({
      version: PENDING_QUEUE_STORAGE_VERSION,
      items,
    }),
  );
}

async function mutateItems(
  updater: (items: PendingQueueItem[]) => PendingQueueItem[],
): Promise<void> {
  const state = await readState();
  await writeItems(updater(state.items));
}

/**
 * Apply a change against its desired end state. Safe to re-run if the system
 * is already at that state: returns `dirtyRules=false` when nothing changed.
 *
 * `dirtyRules` captures rule-affecting changes (blocklist/enabled). Lockout
 * toggles never affect DNR rules and always return `false` regardless of
 * whether state changed.
 */
export async function applyPendingOperationIdempotent(
  op: PendingChangeInput | PendingChange,
): Promise<{ dirtyRules: boolean }> {
  return withWatcherSuppression(async () => {
    if (op.type === 'add') {
      const site = op.payload;
      const blocklist = await blocklistStorage.getValue();
      if (blocklist.some((s) => s.id === site.id || s.url === site.url)) {
        return { dirtyRules: false };
      }
      await blocklistStorage.setValue([...blocklist, site]);
      return { dirtyRules: true };
    }

    if (op.type === 'remove') {
      const { siteId } = op.payload;
      const blocklist = await blocklistStorage.getValue();
      if (!blocklist.some((s) => s.id === siteId)) {
        return { dirtyRules: false };
      }
      await blocklistStorage.setValue(blocklist.filter((s) => s.id !== siteId));
      return { dirtyRules: true };
    }

    if (op.type === 'setEnabled') {
      const current = await enabledStorage.getValue();
      if (current === op.payload.enabled) return { dirtyRules: false };
      await enabledStorage.setValue(op.payload.enabled);
      return { dirtyRules: true };
    }

    if (op.type === 'enableLockout' || op.type === 'disableLockout') {
      const target = op.type === 'enableLockout';
      const lockout = await lockoutStorage.getValue();
      if (lockout.enabled === target) return { dirtyRules: false };
      await lockoutStorage.setValue({ ...lockout, enabled: target });
      return { dirtyRules: false };
    }

    return { dirtyRules: false };
  });
}

/**
 * Append a new queued change and reconcile the single queue alarm. Delay is
 * read from `lockoutStorage.delayMinutes` at enqueue time.
 */
export async function enqueuePendingChange(
  input: PendingChangeInput,
): Promise<PendingQueueItem> {
  const now = Date.now();
  const lockout = await lockoutStorage.getValue();
  const scheduledFor = now + lockout.delayMinutes * 60 * 1000;
  const id = crypto.randomUUID();

  const item: PendingQueueItem = {
    id,
    type: input.type,
    // payload is narrowed per type; the union aligns with PendingChange.
    payload: input.payload as PendingQueueItem['payload'],
    scheduledFor,
    status: 'pending',
    attemptCount: 0,
    operationId: id,
    createdAt: now,
    updatedAt: now,
    version: PENDING_QUEUE_STORAGE_VERSION,
  } as PendingQueueItem;

  const state = await readState();
  await writeItems([...state.items, item]);
  await reconcileQueueAlarm();

  logInfo('enqueue', {
    operationId: item.operationId,
    type: item.type,
    scheduledFor: new Date(scheduledFor).toISOString(),
    queueSize: state.items.length + 1,
  });

  return item;
}

/**
 * Remove a queued item by id. No-ops for unknown ids. For items currently
 * in `processing` state the in-flight attempt is not interrupted; cancel is
 * ignored and logged.
 */
export async function cancelPendingChangeById(id: string): Promise<void> {
  const state = await readState();
  const item = state.items.find((i) => i.id === id);
  if (!item) return;
  if (item.status === 'processing') {
    logWarn('cancel_ignored_processing', { operationId: item.operationId });
    return;
  }
  await writeItems(state.items.filter((i) => i.id !== id));
  await reconcileQueueAlarm();
  logInfo('cancel', {
    operationId: item.operationId,
    type: item.type,
    previousStatus: item.status,
  });
}

/**
 * Pick the next `pending` item whose time has come, mark it `processing`,
 * apply it idempotently, and either remove it (on success) or schedule a
 * retry / dead-letter (on failure). Never relies on a batched final write.
 *
 * Returns `dirty=true` if any applied item changed rule-affecting state.
 * The caller is responsible for rebuilding rules at most once.
 */
export async function drainDuePendingChanges(): Promise<{ dirty: boolean }> {
  if (drainInFlight) return drainInFlight;

  drainInFlight = (async () => {
    const drainStart = Date.now();
    let dirty = false;
    let processed = 0;
    let succeeded = 0;
    let failed = 0;

    try {
      for (let i = 0; i < MAX_ITEMS_PER_DRAIN; i++) {
        const state = await readState();
        const now = Date.now();
        const due = sortDueItems(state.items, now);

        if (due.length === 0) break;
        const item = due[0];
        processed++;

        const markedAt = Date.now();
        await mutateItems((items) =>
          items.map((i2) =>
            i2.id === item.id
              ? {
                  ...i2,
                  status: 'processing',
                  processingStartedAt: markedAt,
                  updatedAt: markedAt,
                }
              : i2,
          ),
        );

        try {
          const { dirtyRules } = await applyPendingOperationIdempotent(item);
          if (dirtyRules) dirty = true;
          await mutateItems((items) => items.filter((i2) => i2.id !== item.id));
          succeeded++;
          logInfo('apply_success', {
            operationId: item.operationId,
            type: item.type,
            dirtyRules,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          failed++;
          logWarn('apply_failure', {
            operationId: item.operationId,
            type: item.type,
            error: msg,
          });
          await handleItemFailure(item.id, msg);
        }
      }
    } finally {
      await reconcileQueueAlarm();
      const afterState = await readState();
      logInfo('drain_complete', {
        durationMs: Date.now() - drainStart,
        processed,
        succeeded,
        failed,
        queueSize: afterState.items.length,
        dirty,
      });
      drainInFlight = null;
    }

    return { dirty };
  })();

  return drainInFlight;
}

async function handleItemFailure(id: string, errorMsg: string): Promise<void> {
  const now = Date.now();
  await mutateItems((items) =>
    items.map((item) => {
      if (item.id !== id) return item;
      const next = applyFailureTransition(item, errorMsg, now, RETRY_POLICY);
      if (next.status === 'failed') {
        logError('dead_letter', {
          operationId: item.operationId,
          type: item.type,
          attemptCount: next.attemptCount,
          error: errorMsg,
        });
      } else {
        logInfo('retry_scheduled', {
          operationId: item.operationId,
          type: item.type,
          attemptCount: next.attemptCount,
          nextAttemptAt: new Date(next.scheduledFor).toISOString(),
        });
      }
      return next;
    }),
  );
}

/**
 * Recompute the single queue alarm to the next due `pending` item. If no
 * eligible items remain, the alarm is cleared. Avoids thrashing by skipping
 * resets that land within ~0.5s of the existing alarm time.
 */
export async function reconcileQueueAlarm(): Promise<void> {
  const state = await readState();
  const pendingItems = state.items.filter((i) => i.status === 'pending');

  if (pendingItems.length === 0) {
    const existing = await browser.alarms.get(QUEUE_ALARM_NAME);
    if (existing) {
      await browser.alarms.clear(QUEUE_ALARM_NAME);
      logInfo('alarm_cleared');
    }
    return;
  }

  const nextTime = Math.min(...pendingItems.map((i) => i.scheduledFor));
  const when = Math.max(Date.now() + MIN_ALARM_DELAY_MS, nextTime);

  const existing = await browser.alarms.get(QUEUE_ALARM_NAME);
  if (
    existing &&
    Math.abs((existing.scheduledTime ?? 0) - when) < ALARM_RESET_THRESHOLD_MS
  ) {
    return;
  }

  await browser.alarms.create(QUEUE_ALARM_NAME, { when });
  logInfo('alarm_scheduled', {
    when: new Date(when).toISOString(),
    pendingCount: pendingItems.length,
  });
}

/**
 * Requeue any `processing` items whose attempt has been alive longer than
 * `PROCESSING_STALE_MS`. Stale processing is treated as unfinished work
 * (service worker likely died mid-apply), not as a failed attempt — the
 * retry budget is not consumed.
 */
export async function recoverStaleProcessingItems(
  now: number = Date.now(),
): Promise<void> {
  const state = await readState();
  const { items, recovered } = applyStaleProcessingRecovery(
    state.items,
    now,
    DEFAULT_PROCESSING_STALE_MS,
  );
  if (recovered.length === 0) return;
  for (const r of recovered) {
    logWarn('recover_stale_processing', {
      operationId: r.operationId,
      type: r.type,
      recoveredAt: new Date(now).toISOString(),
    });
  }
  await writeItems(items);
}

/**
 * One-time migration from legacy `sync:pendingChanges` records and legacy
 * per-item alarm names. Idempotent: safe to call on every startup. Invalid
 * records are dropped with a structured warning. Legacy alarms matching the
 * `pending-*` pattern (but not the current queue alarm) are cleared.
 */
export async function migrateLegacyQueue(): Promise<void> {
  if (migrationInFlight) return migrationInFlight;

  migrationInFlight = (async () => {
    const legacy = await legacyPendingChangesStorage.getValue();
    const alarms = await browser.alarms.getAll();
    const legacyAlarms = alarms.filter(
      (a) => a.name !== QUEUE_ALARM_NAME && a.name.startsWith('pending-'),
    );

    const hasLegacyRecords = Array.isArray(legacy) && legacy.length > 0;
    if (!hasLegacyRecords && legacyAlarms.length === 0) return;

    if (hasLegacyRecords) {
      const now = Date.now();
      const migrated: PendingQueueItem[] = [];
      let dropped = 0;

      for (const raw of legacy) {
        const converted = convertLegacyRecord(raw, now, PENDING_QUEUE_STORAGE_VERSION);
        if (!converted) {
          dropped++;
          logWarn('migrate_drop_invalid', { record: raw });
          continue;
        }
        migrated.push(converted);
      }

      const state = await readState();
      const existingIds = new Set(state.items.map((i) => i.id));
      const merged = [
        ...state.items,
        ...migrated.filter((i) => !existingIds.has(i.id)),
      ];
      await writeItems(merged);
      await legacyPendingChangesStorage.removeValue();

      logInfo('migrate_records', {
        migrated: migrated.length,
        dropped,
        newQueueSize: merged.length,
      });
    }

    for (const a of legacyAlarms) {
      await browser.alarms.clear(a.name);
    }
    if (legacyAlarms.length > 0) {
      logInfo('migrate_legacy_alarms_cleared', { count: legacyAlarms.length });
    }
  })();

  try {
    await migrationInFlight;
  } finally {
    // Keep the promise cached so concurrent callers share the same run, but
    // allow future explicit re-runs to execute fresh logic if needed.
    migrationInFlight = null;
  }
}

/**
 * Startup / onStartup / onInstalled flow: migrate legacy data, recover stale
 * processing items, drain what's due, reconcile the alarm, and report whether
 * rules need to be rebuilt. The caller owns the single rebuild.
 */
export async function runStartupQueueFlow(): Promise<{ dirty: boolean }> {
  logInfo('startup_flow_begin');
  await migrateLegacyQueue();
  await recoverStaleProcessingItems();
  const result = await drainDuePendingChanges();
  await reconcileQueueAlarm();
  logInfo('startup_flow_end', { dirty: result.dirty });
  return result;
}

/**
 * Debug/observability helpers — intentionally sparse.
 */
export async function getQueueDiagnostics(): Promise<{
  queueSize: number;
  byStatus: { pending: number; processing: number; failed: number };
  nextPendingAt: number | null;
}> {
  const state = await readState();
  const byStatus = { pending: 0, processing: 0, failed: 0 };
  for (const item of state.items) byStatus[item.status]++;
  const pendingTimes = state.items
    .filter((i) => i.status === 'pending')
    .map((i) => i.scheduledFor);
  return {
    queueSize: state.items.length,
    byStatus,
    nextPendingAt: pendingTimes.length ? Math.min(...pendingTimes) : null,
  };
}
