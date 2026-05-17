import { defineBackground } from 'wxt/utils/define-background';
import {
  blocklistStorage,
  enabledStorage,
  installedAtStorage,
} from '../lib/storage';
import { rebuildRules } from '../lib/rules';
import { initPathBlockListeners } from '../lib/pathBlock';
import {
  drainDuePendingChanges,
  isQueueWriteActive,
  QUEUE_ALARM_NAME,
  runStartupQueueFlow,
} from '../lib/pendingQueue';

export default defineBackground(() => {
  initPathBlockListeners();

  // Fire-and-forget a startup flow on service-worker boot. The flow is
  // idempotent and bounded; it migrates legacy state, recovers stale
  // `processing` items, drains what's due, and rebuilds rules once if needed.
  void bootstrap();

  async function bootstrap(): Promise<void> {
    const { dirty } = await runStartupQueueFlow();
    // Always rebuild on startup for consistency (e.g. fresh SW, cross-device
    // sync change applied while we were asleep). `dirty` is informational here.
    await rebuildRules();
    void dirty;
  }

  browser.runtime.onInstalled.addListener(async () => {
    const installedAt = await installedAtStorage.getValue();
    if (!installedAt) await installedAtStorage.setValue(Date.now());
    await bootstrap();
  });

  browser.runtime.onStartup.addListener(async () => {
    await bootstrap();
  });

  // Watchers cover external mutations (other devices via sync, or UI paths
  // that bypass lockout helpers). Suppressed while the queue module is
  // writing so a queued drain triggers at most one final rebuild via the
  // alarm handler below.
  blocklistStorage.watch(() => {
    if (isQueueWriteActive()) return;
    void rebuildRules();
  });
  enabledStorage.watch(() => {
    if (isQueueWriteActive()) return;
    void rebuildRules();
  });

  browser.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== QUEUE_ALARM_NAME) return;
    const { dirty } = await drainDuePendingChanges();
    if (dirty) await rebuildRules();
  });
});
