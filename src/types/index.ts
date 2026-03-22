export interface BlockedSite {
  id: string;
  url: string;
  urlFilter: string;
  addedAt: number;
  label?: string;
}

export type PendingChangeType = 'add' | 'remove' | 'setEnabled' | 'enableLockout' | 'disableLockout';

export interface PendingChange {
  id: string;
  type: PendingChangeType;
  payload: BlockedSite | { siteId: string } | { enabled: boolean } | null;
  scheduledFor: number;
  alarmName: string;
}

export interface LockoutSettings {
  enabled: boolean;
  delayMinutes: number;
}
