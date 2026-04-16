import { describe, expect, it } from 'vitest';
import type { PendingQueueItem } from '../types';
import {
  applyFailureTransition,
  applyStaleProcessingRecovery,
  computeNextRetryAt,
  convertLegacyRecord,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_RETRY_POLICY,
  normalizeQueueState,
  sortDueItems,
} from './pendingQueue.internal';

const VERSION = 2;
const NOW = 1_700_000_000_000;

function makeItem(overrides: Partial<PendingQueueItem>): PendingQueueItem {
  const base: PendingQueueItem = {
    id: 'item-1',
    type: 'remove',
    payload: { siteId: 'site-1' },
    scheduledFor: NOW,
    status: 'pending',
    attemptCount: 0,
    operationId: 'item-1',
    createdAt: NOW - 1_000,
    updatedAt: NOW - 1_000,
    version: VERSION,
  };
  return { ...base, ...overrides } as PendingQueueItem;
}

describe('computeNextRetryAt', () => {
  it('scales exponentially from the base backoff', () => {
    expect(computeNextRetryAt(1, NOW)).toBe(NOW + 30_000);
    expect(computeNextRetryAt(2, NOW)).toBe(NOW + 60_000);
    expect(computeNextRetryAt(3, NOW)).toBe(NOW + 120_000);
    expect(computeNextRetryAt(4, NOW)).toBe(NOW + 240_000);
  });

  it('saturates at the max backoff', () => {
    const huge = computeNextRetryAt(50, NOW);
    expect(huge).toBe(NOW + DEFAULT_RETRY_POLICY.maxBackoffMs);
  });

  it('handles attemptCount=0 defensively (treats as 1st retry)', () => {
    expect(computeNextRetryAt(0, NOW)).toBe(NOW + 30_000);
  });
});

describe('sortDueItems', () => {
  it('filters out non-pending and not-yet-due items', () => {
    const items = [
      makeItem({ id: 'a', status: 'processing', scheduledFor: NOW - 1 }),
      makeItem({ id: 'b', status: 'failed', scheduledFor: NOW - 1 }),
      makeItem({ id: 'c', status: 'pending', scheduledFor: NOW + 1_000 }),
      makeItem({ id: 'd', status: 'pending', scheduledFor: NOW - 1 }),
    ];
    const result = sortDueItems(items, NOW);
    expect(result.map((i) => i.id)).toEqual(['d']);
  });

  it('orders by scheduledFor then createdAt then id (deterministic)', () => {
    const items = [
      makeItem({ id: 'z', scheduledFor: NOW - 10, createdAt: 100 }),
      makeItem({ id: 'a', scheduledFor: NOW - 10, createdAt: 100 }),
      makeItem({ id: 'b', scheduledFor: NOW - 5, createdAt: 50 }),
      makeItem({ id: 'c', scheduledFor: NOW - 10, createdAt: 50 }),
    ];
    const result = sortDueItems(items, NOW);
    expect(result.map((i) => i.id)).toEqual(['c', 'a', 'z', 'b']);
  });
});

describe('applyFailureTransition', () => {
  it('requeues with incremented attempt and computed backoff when under max', () => {
    const item = makeItem({ attemptCount: 1, status: 'processing' });
    const next = applyFailureTransition(item, 'boom', NOW);
    expect(next.status).toBe('pending');
    expect(next.attemptCount).toBe(2);
    expect(next.lastError).toBe('boom');
    expect(next.processingStartedAt).toBeUndefined();
    expect(next.scheduledFor).toBe(NOW + 60_000);
    expect(item.attemptCount).toBe(1); // input unchanged
  });

  it('transitions to failed (dead-letter) once maxAttempts reached', () => {
    const item = makeItem({ attemptCount: DEFAULT_MAX_ATTEMPTS - 1, status: 'processing' });
    const next = applyFailureTransition(item, 'final', NOW);
    expect(next.status).toBe('failed');
    expect(next.attemptCount).toBe(DEFAULT_MAX_ATTEMPTS);
    expect(next.lastError).toBe('final');
  });

  it('respects a custom retry policy', () => {
    const item = makeItem({ attemptCount: 0 });
    const next = applyFailureTransition(item, 'x', NOW, {
      maxAttempts: 2,
      baseBackoffMs: 1_000,
      maxBackoffMs: 5_000,
    });
    expect(next.status).toBe('pending');
    expect(next.scheduledFor).toBe(NOW + 1_000);

    const final = applyFailureTransition(next, 'x', NOW, {
      maxAttempts: 2,
      baseBackoffMs: 1_000,
      maxBackoffMs: 5_000,
    });
    expect(final.status).toBe('failed');
  });
});

describe('applyStaleProcessingRecovery', () => {
  it('requeues processing items older than the stale threshold without consuming retries', () => {
    const items = [
      makeItem({ id: 'fresh', status: 'processing', processingStartedAt: NOW - 5_000, attemptCount: 1 }),
      makeItem({ id: 'stale', status: 'processing', processingStartedAt: NOW - 120_000, attemptCount: 1 }),
      makeItem({ id: 'pending', status: 'pending' }),
    ];
    const { items: out, recovered } = applyStaleProcessingRecovery(items, NOW, 60_000);
    expect(recovered.map((r) => r.id)).toEqual(['stale']);
    const stale = out.find((i) => i.id === 'stale')!;
    expect(stale.status).toBe('pending');
    expect(stale.processingStartedAt).toBeUndefined();
    expect(stale.attemptCount).toBe(1); // unchanged
    expect(stale.updatedAt).toBe(NOW);
    const fresh = out.find((i) => i.id === 'fresh')!;
    expect(fresh.status).toBe('processing'); // untouched
  });

  it('is a no-op when nothing is stale', () => {
    const items = [makeItem({ status: 'pending' })];
    const { items: out, recovered } = applyStaleProcessingRecovery(items, NOW, 60_000);
    expect(out).toEqual(items);
    expect(recovered).toEqual([]);
  });

  it('falls back to updatedAt when processingStartedAt is missing', () => {
    const items = [
      makeItem({ id: 'x', status: 'processing', processingStartedAt: undefined, updatedAt: NOW - 120_000 }),
    ];
    const { recovered } = applyStaleProcessingRecovery(items, NOW, 60_000);
    expect(recovered.map((r) => r.id)).toEqual(['x']);
  });
});

describe('convertLegacyRecord', () => {
  it('converts a valid v1 record into a v2 queue item', () => {
    const raw = {
      id: 'legacy-1',
      alarmName: 'pending-legacy-1',
      type: 'remove',
      payload: { siteId: 'abc' },
      scheduledFor: NOW + 60_000,
    };
    const out = convertLegacyRecord(raw, NOW, VERSION);
    expect(out).not.toBeNull();
    expect(out!.id).toBe('legacy-1');
    expect(out!.operationId).toBe('legacy-1');
    expect(out!.status).toBe('pending');
    expect(out!.attemptCount).toBe(0);
    expect(out!.scheduledFor).toBe(NOW + 60_000);
    expect(out!.createdAt).toBe(NOW);
    expect(out!.updatedAt).toBe(NOW);
    expect(out!.version).toBe(VERSION);
  });

  it('accepts every known operation type', () => {
    const types = ['add', 'remove', 'setEnabled', 'enableLockout', 'disableLockout'] as const;
    for (const type of types) {
      const raw = { id: `id-${type}`, type, payload: null, scheduledFor: NOW };
      expect(convertLegacyRecord(raw, NOW, VERSION)?.type).toBe(type);
    }
  });

  it('rejects malformed records', () => {
    expect(convertLegacyRecord(null, NOW, VERSION)).toBeNull();
    expect(convertLegacyRecord('not-an-object', NOW, VERSION)).toBeNull();
    expect(convertLegacyRecord({}, NOW, VERSION)).toBeNull();
    expect(convertLegacyRecord({ id: 1, type: 'remove', scheduledFor: NOW }, NOW, VERSION)).toBeNull();
    expect(convertLegacyRecord({ id: 'x', type: 'nope', scheduledFor: NOW }, NOW, VERSION)).toBeNull();
    expect(convertLegacyRecord({ id: 'x', type: 'remove' }, NOW, VERSION)).toBeNull();
  });
});

describe('normalizeQueueState', () => {
  it('returns a clean empty state for nullish or malformed input', () => {
    expect(normalizeQueueState(null, VERSION)).toEqual({ version: VERSION, items: [] });
    expect(normalizeQueueState(undefined, VERSION)).toEqual({ version: VERSION, items: [] });
    expect(normalizeQueueState({}, VERSION)).toEqual({ version: VERSION, items: [] });
    expect(normalizeQueueState({ version: 1 }, VERSION)).toEqual({ version: VERSION, items: [] });
  });

  it('preserves items array when present', () => {
    const item = makeItem({});
    const out = normalizeQueueState({ version: 2, items: [item] }, VERSION);
    expect(out.items).toHaveLength(1);
    expect(out.items[0].id).toBe(item.id);
  });
});
