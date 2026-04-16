import { lockoutStorage } from './storage';
import type { PendingChangeInput } from '../types';
import { rebuildRules } from './rules';
import {
  applyPendingOperationIdempotent,
  cancelPendingChangeById,
  enqueuePendingChange,
} from './pendingQueue';

/**
 * Apply a change right now (no deferral). Used when lockout is disabled or
 * for operation types that always bypass lockout (`add`, `enableLockout`).
 * Rebuilds DNR rules at most once, and only if state actually changed.
 */
export async function applyChangeImmediate(input: PendingChangeInput): Promise<void> {
  console.log('[Defer][lockout] applyChangeImmediate', input.type);
  const { dirtyRules } = await applyPendingOperationIdempotent(input);
  if (dirtyRules) await rebuildRules();
}

/**
 * Route a change through either the immediate path or the queued path.
 * `add` and `enableLockout` always apply immediately — lockout only delays
 * actions that reduce blocking (removal/disable).
 */
export async function requestChange(input: PendingChangeInput): Promise<'applied' | 'queued'> {
  const lockout = await lockoutStorage.getValue();
  const bypassesLockout = input.type === 'add' || input.type === 'enableLockout';

  if (!lockout.enabled || bypassesLockout) {
    await applyChangeImmediate(input);
    return 'applied';
  }

  await enqueuePendingChange(input);
  return 'queued';
}

/**
 * Cancel a queued change. Delegates to the queue module so all queue-storage
 * mutations stay owned there.
 */
export async function cancelPendingChange(id: string): Promise<void> {
  await cancelPendingChangeById(id);
}
