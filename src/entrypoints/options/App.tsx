import { useState, useEffect, useRef } from "react";
import {
  blocklistStorage,
  enabledStorage,
  lockoutStorage,
  pendingQueueStorage,
  installedAtStorage,
} from "../../lib/storage";
import { requestChange, cancelPendingChange } from "../../lib/lockout";
import {
  parseBlockInput,
  buildBlockedSiteFields,
  isBlockTargetDuplicate,
} from "../../lib/utils";
import type {
  BlockedSite,
  LockoutSettings,
  PendingQueueItem,
} from "../../types";

function formatDate(ts: number) {
  return new Date(ts).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function useCountdown(scheduledFor: number) {
  const [remaining, setRemaining] = useState(() =>
    Math.max(0, scheduledFor - Date.now()),
  );
  useEffect(() => {
    const interval = setInterval(() => {
      const r = Math.max(0, scheduledFor - Date.now());
      setRemaining(r);
    }, 1000);
    return () => clearInterval(interval);
  }, [scheduledFor]);
  const minutes = Math.floor(remaining / 60000);
  const seconds = Math.floor((remaining % 60000) / 1000);
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

function PendingRow({
  item,
  siteUrl,
  onCancel,
}: {
  item: PendingQueueItem;
  siteUrl?: string;
  onCancel: () => void;
}) {
  const countdown = useCountdown(item.scheduledFor);

  function describeChange(): string {
    if (item.type === "add") return `Block ${item.payload.url}`;
    if (item.type === "remove")
      return siteUrl ? `Unblock ${siteUrl}` : `Unblock site`;
    if (item.type === "setEnabled")
      return `Set blocking ${item.payload.enabled ? "on" : "off"}`;
    if (item.type === "disableLockout") return `Disable lockout`;
    return item.type;
  }

  const isProcessing = item.status === "processing";
  const isRetrying = item.status === "pending" && item.attemptCount > 0;

  return (
    <div className="flex items-center justify-between bg-forest-900 rounded px-4 py-2">
      <div>
        <p className="text-sm text-slate-200">{describeChange()}</p>
        <p className="text-xs text-slate-400">
          {isProcessing ? "Applying…" : `Applies in ${countdown}`}
          {isRetrying && ` · retry ${item.attemptCount}`}
        </p>
        {item.lastError && (
          <p className="text-xs text-amber-300">Last error: {item.lastError}</p>
        )}
      </div>
      <button
        onClick={onCancel}
        disabled={isProcessing}
        className="text-xs text-red-400 hover:text-red-300 disabled:text-slate-600 disabled:hover:text-slate-600 ml-4 flex-shrink-0 transition-colors"
      >
        Cancel
      </button>
    </div>
  );
}

export default function App() {
  const [blocklist, setBlocklist] = useState<BlockedSite[]>([]);
  const [enabled, setEnabled] = useState(true);
  const [lockout, setLockout] = useState<LockoutSettings>({
    enabled: false,
    delayMinutes: 20,
  });
  const [pending, setPending] = useState<PendingQueueItem[]>([]);
  const [installedAt, setInstalledAt] = useState(0);

  const [addInput, setAddInput] = useState("");
  const [addError, setAddError] = useState("");
  const [addStatus, setAddStatus] = useState("");

  const [delayInput, setDelayInput] = useState("20");
  const [settingsStatus, setSettingsStatus] = useState("");

  const sortedBlocklist = [...blocklist].sort((a, b) => b.addedAt - a.addedAt);
  const activePending = pending.filter((item) => item.status !== "failed");
  const failedPending = pending.filter((item) => item.status === "failed");
  const queuedRemovalSiteIds = new Set<string>(
    activePending
      .filter((item) => item.type === "remove")
      .map((item) => item.payload.siteId),
  );

  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([
      blocklistStorage.getValue(),
      enabledStorage.getValue(),
      lockoutStorage.getValue(),
      pendingQueueStorage.getValue(),
      installedAtStorage.getValue(),
    ]).then(([bl, en, lo, queue, ia]) => {
      setBlocklist(bl);
      setEnabled(en);
      setLockout(lo);
      setDelayInput(String(lo.delayMinutes));
      setPending(queue.items);
      setInstalledAt(ia);
    });

    const unwatchers = [
      blocklistStorage.watch(setBlocklist),
      enabledStorage.watch(setEnabled),
      lockoutStorage.watch((lo) => {
        setLockout(lo);
        setDelayInput(String(lo.delayMinutes));
      }),
      pendingQueueStorage.watch((queue) => setPending(queue.items)),
    ];
    return () => unwatchers.forEach((u) => u());
  }, []);

  function showAddStatus(msg: string) {
    setAddStatus(msg);
    setTimeout(() => setAddStatus(""), 3000);
  }

  function showSettingsStatus(msg: string) {
    setSettingsStatus(msg);
    setTimeout(() => setSettingsStatus(""), 3000);
  }

  async function handleAdd() {
    setAddError("");
    const target = parseBlockInput(addInput);
    if (!target) {
      setAddError("Invalid domain or URL");
      return;
    }
    if (isBlockTargetDuplicate(blocklist, target.displayUrl)) {
      setAddError("Already blocked");
      // If a duplicate add races (e.g. due to quick Enter presses), ensure the UI doesn't
      // get stuck showing the submitted value.
      setAddInput("");
      return;
    }
    const site: BlockedSite = {
      id: crypto.randomUUID(),
      ...buildBlockedSiteFields(target.domain, target.path),
      addedAt: Date.now(),
    };
    // Clear immediately so popout / re-renders don't leave stale text behind.
    setAddInput("");
    await requestChange({ type: "add", payload: site });
    showAddStatus("Site blocked!");
  }

  async function handleRemove(siteId: string) {
    const result = await requestChange({ type: "remove", payload: { siteId } });
    if (result === "queued")
      showAddStatus(`Removal queued — applies in ${lockout.delayMinutes} min`);
  }

  async function handleToggleEnabled() {
    const result = await requestChange({
      type: "setEnabled",
      payload: { enabled: !enabled },
    });
    if (result === "queued")
      showSettingsStatus(
        `Change queued — applies in ${lockout.delayMinutes} min`,
      );
  }

  async function handleToggleLockout() {
    console.log(
      "[Defer] options: handleToggleLockout, lockout.enabled =",
      lockout.enabled,
    );
    try {
      if (lockout.enabled) {
        const result = await requestChange({
          type: "disableLockout",
          payload: null,
        });
        showSettingsStatus(
          result === "queued"
            ? `Queued — disables lockout in ${lockout.delayMinutes} min`
            : "Lockout disabled",
        );
      } else {
        const delay = Math.min(60, Math.max(5, Number(delayInput) || 20));
        console.log("[Defer] options: enabling lockout with delay =", delay);
        await lockoutStorage.setValue({ enabled: true, delayMinutes: delay });
        showSettingsStatus("Lockout enabled");
      }
    } catch (err) {
      console.error("[Defer] options: handleToggleLockout error", err);
      showSettingsStatus("Error — check console");
    }
  }

  async function handleSaveDelay() {
    const delay = Math.min(60, Math.max(5, Number(delayInput) || 20));
    setDelayInput(String(delay));
    await lockoutStorage.setValue({ ...lockout, delayMinutes: delay });
    showSettingsStatus("Delay saved");
  }

  async function handleCancel(changeId: string) {
    await cancelPendingChange(changeId);
  }

  function handleExport() {
    const data = {
      version: "1.0",
      exportedAt: new Date().toISOString(),
      blocklist: blocklist.map((s) => ({
        url: s.url,
        label: s.label,
        addedAt: s.addedAt,
      })),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `defer-export-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const data = JSON.parse(ev.target?.result as string);
        if (data.version !== "1.0" || !Array.isArray(data.blocklist)) {
          alert("Invalid import file format.");
          return;
        }
        const toAdd: BlockedSite[] = [];
        for (const entry of data.blocklist) {
          const target = parseBlockInput(entry.url);
          if (!target) continue;
          if (isBlockTargetDuplicate(blocklist, target.displayUrl)) continue;
          if (toAdd.some((s) => s.url === target.displayUrl)) continue;
          toAdd.push({
            id: crypto.randomUUID(),
            ...buildBlockedSiteFields(target.domain, target.path),
            addedAt: entry.addedAt ?? Date.now(),
            label: entry.label,
          });
        }
        if (toAdd.length === 0) {
          alert("No new sites to import.");
          return;
        }
        for (const site of toAdd) {
          await requestChange({ type: "add", payload: site });
        }
        showAddStatus(`Imported ${toAdd.length} site(s)`);
      } catch {
        alert("Failed to parse import file. Make sure it is valid JSON.");
      }
      if (fileRef.current) fileRef.current.value = "";
    };
    reader.readAsText(file);
  }

  return (
    <div data-testid="options-root" className="min-h-screen bg-forest-950 text-slate-100 py-10 px-4">
      <div className="max-w-2xl mx-auto flex flex-col gap-8">
        <h1 className="text-2xl font-bold">🛡 Defer</h1>

        {/* Section 1: Blocklist */}
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold text-slate-200 border-b border-forest-700 pb-2">
            Blocked Sites
          </h2>
          <div className="flex gap-2">
            <input
              data-testid="domain-input"
              type="text"
              value={addInput}
              onChange={(e) => {
                setAddInput(e.target.value);
                setAddError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="e.g. reddit.com or youtube.com/"
              className="flex-1 bg-forest-900 text-slate-100 text-sm px-3 py-2 rounded border border-forest-700 placeholder-slate-500 focus:outline-none focus:border-emerald-400"
            />
            <button
              data-testid="add-button"
              onClick={handleAdd}
              className="bg-emerald-500 hover:bg-emerald-400 text-forest-950 font-semibold text-sm px-4 py-2 rounded transition-colors"
            >
              Block
            </button>
          </div>
          {addError && <p data-testid="add-error" className="text-red-400 text-sm">{addError}</p>}
          {addStatus && <p data-testid="add-status" className="text-emerald-400 text-sm">{addStatus}</p>}

          {sortedBlocklist.length === 0 ? (
            <p className="text-slate-500 text-sm">No sites blocked yet.</p>
          ) : (
            <ul data-testid="blocklist" className="flex flex-col gap-1">
              {sortedBlocklist.map((site) => (
                <li
                  key={site.id}
                  data-testid="blocklist-item"
                  data-domain={site.url}
                  className="flex items-center justify-between bg-forest-900 rounded px-4 py-2"
                >
                  <div>
                    <span className="text-sm text-slate-200">{site.url}</span>
                    {site.label && (
                      <span className="text-xs text-slate-400 ml-2">
                        {site.label}
                      </span>
                    )}
                    <p className="text-xs text-slate-500">
                      Added {formatDate(site.addedAt)}
                    </p>
                    {queuedRemovalSiteIds.has(site.id) && (
                      <span className="mt-1 inline-block text-[10px] text-amber-200 bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 rounded">
                        Unblock queued
                      </span>
                    )}
                  </div>
                  <button
                    data-testid="remove-button"
                    aria-label={`Remove ${site.url}`}
                    onClick={() => handleRemove(site.id)}
                    disabled={queuedRemovalSiteIds.has(site.id)}
                    className="text-slate-500 hover:text-red-400 text-sm ml-4 flex-shrink-0 transition-colors disabled:text-slate-700 disabled:hover:text-slate-700 disabled:cursor-not-allowed"
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Section 2: Import/Export */}
        {/* // TODO disabling import/export for now  */}
        {/* <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-slate-200 border-b border-forest-700 pb-2">Import / Export</h2>
          <div className="flex gap-3 flex-wrap">
            <button
              onClick={handleExport}
              className="bg-forest-800 hover:bg-forest-700 text-slate-100 text-sm font-medium px-4 py-2 rounded transition-colors"
            >
              Export JSON
            </button>
            <label className="bg-forest-800 hover:bg-forest-700 text-slate-100 text-sm font-medium px-4 py-2 rounded transition-colors cursor-pointer">
              Import JSON
              <input ref={fileRef} type="file" accept=".json" className="hidden" onChange={handleImport} />
            </label>
          </div>
        </section> */}

        {/* Section 3: Pending changes */}
        {activePending.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-emerald-400 border-b border-forest-700 pb-2">
              Pending Changes ({activePending.length})
            </h2>
            <div className="flex flex-col gap-2">
              {activePending.map((item) => (
                <PendingRow
                  key={item.id}
                  item={item}
                  siteUrl={
                    item.type === "remove"
                      ? blocklist.find((s) => s.id === item.payload.siteId)?.url
                      : undefined
                  }
                  onCancel={() => handleCancel(item.id)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Section 3b: Failed changes (dead-letter) */}
        {failedPending.length > 0 && (
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold text-red-400 border-b border-forest-700 pb-2">
              Failed ({failedPending.length})
            </h2>
            <div className="flex flex-col gap-2">
              {failedPending.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between bg-forest-900 rounded px-4 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm text-slate-200 truncate">
                      {item.type === "add" && `Block ${item.payload.url}`}
                      {item.type === "remove" &&
                        `Unblock ${blocklist.find((s) => s.id === item.payload.siteId)?.url ?? "site"}`}
                      {item.type === "setEnabled" &&
                        `Set blocking ${item.payload.enabled ? "on" : "off"}`}
                      {item.type === "disableLockout" && "Disable lockout"}
                      {item.type === "enableLockout" && "Enable lockout"}
                    </p>
                    <p className="text-xs text-red-300 truncate">
                      {item.attemptCount} attempts ·{" "}
                      {item.lastError ?? "unknown error"}
                    </p>
                  </div>
                  <button
                    onClick={() => handleCancel(item.id)}
                    className="text-xs text-slate-400 hover:text-slate-200 ml-4 flex-shrink-0 transition-colors"
                  >
                    Dismiss
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Section 4: Settings */}
        <section className="flex flex-col gap-4">
          <h2 className="text-lg font-semibold text-slate-200 border-b border-forest-700 pb-2">
            Settings
          </h2>

          {/* Enable/disable blocking */}
          <div className="flex items-center justify-between bg-forest-900 rounded px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-200">
                Blocking enabled
              </p>
              <p className="text-xs text-slate-400">
                Turn off to temporarily allow all sites
              </p>
            </div>
            <button
              data-testid="toggle-enabled"
              aria-label="Toggle blocking enabled"
              aria-pressed={enabled}
              onClick={handleToggleEnabled}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                enabled ? "bg-emerald-500" : "bg-forest-600"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  enabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {/* Lockout toggle */}
          <div className="flex items-center justify-between bg-forest-900 rounded px-4 py-3">
            <div>
              <p className="text-sm font-medium text-slate-200">Lockout mode</p>
              <p className="text-xs text-slate-400">
                Delays removals & disabling by the period below
              </p>
            </div>
            <button
              data-testid="toggle-lockout"
              aria-label="Toggle lockout mode"
              aria-pressed={lockout.enabled}
              onClick={handleToggleLockout}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${
                lockout.enabled ? "bg-emerald-400" : "bg-forest-600"
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  lockout.enabled ? "translate-x-6" : "translate-x-1"
                }`}
              />
            </button>
          </div>

          {/* Delay minutes */}
          <div className="flex items-center gap-3 bg-forest-900 rounded px-4 py-3">
            <div className="flex-1">
              <p className="text-sm font-medium text-slate-200">
                Lockout delay (minutes)
              </p>
              <p className="text-xs text-slate-400">Between 5 and 60 minutes</p>
            </div>
            <input
              type="number"
              min={5}
              max={60}
              value={delayInput}
              onChange={(e) => setDelayInput(e.target.value)}
              className="w-20 bg-forest-800 text-slate-100 text-sm px-3 py-1.5 rounded border border-forest-700 focus:outline-none focus:border-emerald-400 text-center"
            />
            <button
              onClick={handleSaveDelay}
              className="bg-forest-700 hover:bg-forest-600 text-slate-100 text-sm px-3 py-1.5 rounded transition-colors"
            >
              Save
            </button>
          </div>

          {settingsStatus && (
            <p className="text-emerald-400 text-sm">{settingsStatus}</p>
          )}
        </section>

        {/* Section 5: Info */}
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold text-slate-200 border-b border-forest-700 pb-2">
            Info
          </h2>
          <div className="bg-forest-900 rounded px-4 py-3 flex flex-col gap-1 text-sm text-slate-300">
            <p>
              Total sites blocked:{" "}
              <span className="font-semibold text-slate-100">
                {blocklist.length}
              </span>
            </p>
            {installedAt > 0 && (
              <p>
                Installed since:{" "}
                <span className="font-semibold text-slate-100">
                  {formatDate(installedAt)}
                </span>
              </p>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
