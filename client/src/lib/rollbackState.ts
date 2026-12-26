/**
 * CH-3 · 1-Tap Roll Back to Last Good Deploy helpers
 *
 * Pure helpers for:
 *   - Detecting when the latest deploy failed while an earlier deploy is still Live
 *   - Formatting the confirmation bottom-sheet prompt with a clear timestamp
 *   - Identifying which rows can be restored in one tap
 */

import type { DeploymentHistoryItem } from '../types';

export interface RollbackBannerState {
  latestFailed: boolean;
  liveItem: DeploymentHistoryItem | null;
  message: string | null;
}

export function getRollbackBannerState(items: DeploymentHistoryItem[]): RollbackBannerState {
  if (items.length === 0) {
    return { latestFailed: false, liveItem: null, message: null };
  }
  const latest = items[0];
  const liveItem = items.find((item) => item.isActive) ?? null;

  if (latest.status === 'FAILED' && liveItem && liveItem.id !== latest.id) {
    return {
      latestFailed: true,
      liveItem,
      message: 'Your live site is still the previous deploy',
    };
  }

  return { latestFailed: false, liveItem, message: null };
}

export function canRollbackHistoryItem(
  item: DeploymentHistoryItem,
  allowRollback = true,
): boolean {
  return (
    allowRollback &&
    !item.isActive &&
    (item.status === 'SUPERSEDED' || item.status === 'ACTIVE')
  );
}

export function formatRollbackTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'this version';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatRollbackConfirmPrompt(item: DeploymentHistoryItem): string {
  return `Make deploy from ${formatRollbackTimestamp(item.createdAt)} the live version?`;
}
