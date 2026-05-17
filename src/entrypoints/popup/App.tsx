import { useState, useEffect } from 'react';
import { blocklistStorage, enabledStorage, lockoutStorage, pendingQueueStorage } from '../../lib/storage';
import { requestChange } from '../../lib/lockout';
import { parseBlockInput, buildBlockedSiteFields, isBlockTargetDuplicate } from '../../lib/utils';
import type { BlockedSite, LockoutSettings, PendingQueueItem } from '../../types';

export default function App() {
  const [blocklist, setBlocklist] = useState<BlockedSite[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [lockout, setLockout] = useState<LockoutSettings>({ enabled: false, delayMinutes: 20 });
  const [pending, setPending] = useState<PendingQueueItem[]>([]);
  const [inputUrl, setInputUrl] = useState('');
  const [inputError, setInputError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const sortedBlocklist = [...blocklist].sort((a, b) => b.addedAt - a.addedAt);
  const visiblePending = pending.filter(item => item.status !== 'failed');
  const queuedRemovalSiteIds = new Set<string>(
    visiblePending
      .filter(item => item.type === 'remove')
      .map(item => item.payload.siteId),
  );

  useEffect(() => {
    Promise.all([
      blocklistStorage.getValue(),
      enabledStorage.getValue(),
      lockoutStorage.getValue(),
      pendingQueueStorage.getValue(),
    ]).then(([bl, en, lo, queue]) => {
      setBlocklist(bl);
      setEnabled(en);
      setLockout(lo);
      setPending(queue.items);
    });

    const unwatchBlocklist = blocklistStorage.watch(setBlocklist);
    const unwatchEnabled = enabledStorage.watch(setEnabled);
    const unwatchLockout = lockoutStorage.watch(setLockout);
    const unwatchPending = pendingQueueStorage.watch((queue) => setPending(queue.items));

    return () => {
      unwatchBlocklist();
      unwatchEnabled();
      unwatchLockout();
      unwatchPending();
    };
  }, []);

  async function handleToggleEnabled() {
    console.log('[Defer] popup: handleToggleEnabled, current enabled =', enabled);
    const result = await requestChange({ type: 'setEnabled', payload: { enabled: !enabled } });
    if (result === 'queued') {
      showStatus(`Change queued — applies in ${lockout.delayMinutes} min`);
    }
  }

  async function handleToggleLockout() {
    console.log('[Defer] popup: handleToggleLockout, current lockout.enabled =', lockout.enabled);
    try {
      const type = lockout.enabled ? 'disableLockout' : 'enableLockout';
      const result = await requestChange({ type, payload: null });
      if (result === 'queued') {
        showStatus(`Lockout disable queued — applies in ${lockout.delayMinutes} min`);
      } else {
        showStatus(lockout.enabled ? 'Lockout disabled' : 'Lockout enabled');
      }
    } catch (err) {
      console.error('[Defer] popup: handleToggleLockout error', err);
      showStatus('Error — check console');
    }
  }

  async function handleAdd() {
    setInputError('');
    const target = parseBlockInput(inputUrl);
    if (!target) {
      setInputError('Invalid domain or URL');
      return;
    }
    if (isBlockTargetDuplicate(blocklist, target.displayUrl)) {
      setInputError('Already blocked');
      // If a duplicate add races (e.g. due to quick Enter presses), ensure the UI doesn't
      // get stuck showing the submitted value.
      setInputUrl('');
      return;
    }
    const site: BlockedSite = {
      id: crypto.randomUUID(),
      ...buildBlockedSiteFields(target.domain, target.path),
      addedAt: Date.now(),
    };
    // Clear immediately so fast popouts / re-renders don't leave stale text behind.
    setInputUrl('');
    await requestChange({ type: 'add', payload: site });
    showStatus('Blocked!');
  }

  async function handleRemove(siteId: string) {
    const result = await requestChange({ type: 'remove', payload: { siteId } });
    if (result === 'queued') {
      showStatus(`Removal queued — applies in ${lockout.delayMinutes} min`);
    }
  }

  function showStatus(msg: string) {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 3000);
  }

  async function openOptions() {
    try {
      await browser.runtime.openOptionsPage();
    } catch (err) {
      // Some browsers reject openOptionsPage from popup contexts.
      // Fall back to opening the options page URL directly.
      console.warn('[Defer] popup: openOptionsPage failed, using fallback', err);
      const optionsUrl = browser.runtime.getURL('/options.html');
      try {
        if (browser.tabs?.create) {
          await browser.tabs.create({ url: optionsUrl });
          return;
        }
      } catch (fallbackErr) {
        console.error('[Defer] popup: browser.tabs.create fallback failed', fallbackErr);
      }

      // Last resort: open a new tab from the popup window itself.
      window.open(optionsUrl, '_blank');
    }
  }

  return (
    <div data-testid="popup-root" className="w-80 bg-forest-950 text-slate-100 min-h-48 flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-forest-700">
        <span className="font-bold text-base tracking-tight">🛡 Defer</span>
        <div className="flex items-center gap-2">
          {lockout.enabled && (
            <span className="text-xs bg-emerald-500 text-forest-950 font-semibold px-2 py-0.5 rounded-full">
              🔒 Lockout active
            </span>
          )}
          {visiblePending.length > 0 && (
            <span className="text-xs bg-teal-500 text-white font-semibold px-2 py-0.5 rounded-full">
              {visiblePending.length} pending
            </span>
          )}
        </div>
      </div>

      <div className="px-4 py-3 flex flex-col gap-3">
        {/* Enable/disable toggle */}
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-300">Blocking enabled</span>
          <button
            data-testid="toggle-enabled"
            aria-label="Toggle blocking enabled"
            aria-pressed={enabled}
            onClick={handleToggleEnabled}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
              enabled ? 'bg-emerald-500' : 'bg-forest-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Lockout mode toggle */}
        <div className="flex items-center justify-between">
          <span className="text-sm text-slate-300">
            Lockout mode
            <span className="block text-xs text-slate-500">Removals delayed by {lockout.delayMinutes} min</span>
          </span>
          <button
            data-testid="toggle-lockout"
            aria-label="Toggle lockout mode"
            aria-pressed={lockout.enabled}
            onClick={handleToggleLockout}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
              lockout.enabled ? 'bg-emerald-400' : 'bg-forest-600'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                lockout.enabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        {/* Quick-add */}
        <div className="flex gap-2">
          <input
            data-testid="domain-input"
            type="text"
            value={inputUrl}
            onChange={e => { setInputUrl(e.target.value); setInputError(''); }}
            onKeyDown={e => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAdd();
              }
            }}
            placeholder="reddit.com or youtube.com/"
            className="flex-1 bg-forest-900 text-slate-100 text-sm px-3 py-1.5 rounded border border-forest-700 placeholder-slate-500 focus:outline-none focus:border-emerald-400"
          />
          <button
            data-testid="add-button"
            onClick={handleAdd}
            className="bg-emerald-500 hover:bg-emerald-400 text-forest-950 font-semibold text-sm px-3 py-1.5 rounded transition-colors"
          >
            Block
          </button>
        </div>
        {inputError && <p data-testid="input-error" className="text-red-400 text-xs -mt-1">{inputError}</p>}
        {statusMsg && <p data-testid="status-msg" className="text-emerald-400 text-xs -mt-1">{statusMsg}</p>}

        {/* Blocklist */}
        {sortedBlocklist.length > 0 ? (
          <ul data-testid="blocklist" className="max-h-48 overflow-y-auto flex flex-col gap-1">
            {sortedBlocklist.map(site => (
              <li
                key={site.id}
                data-testid="blocklist-item"
                data-domain={site.url}
                className="flex items-center justify-between bg-forest-900 rounded px-3 py-1.5"
              >
                <div className="flex flex-col min-w-0">
                  <span className="text-sm text-slate-200 truncate">{site.url}</span>
                  {queuedRemovalSiteIds.has(site.id) && (
                    <span className="mt-0.5 text-[10px] text-amber-200 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded w-fit">
                      Unblock queued
                    </span>
                  )}
                </div>
                <button
                  data-testid="remove-button"
                  onClick={() => handleRemove(site.id)}
                  className="text-slate-500 hover:text-red-400 text-xs ml-2 flex-shrink-0 transition-colors"
                  title="Remove"
                  aria-label={`Remove ${site.url}`}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-slate-500 text-xs text-center py-2">No sites blocked yet</p>
        )}
      </div>

      {/* Footer */}
      <div className="mt-auto px-4 py-2 border-t border-forest-700">
        <button
          data-testid="manage-all"
          onClick={openOptions}
          className="text-xs text-emerald-400 hover:text-emerald-300 transition-colors"
        >
          Manage all →
        </button>
      </div>
    </div>
  );
}
