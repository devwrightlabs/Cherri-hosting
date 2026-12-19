import type { FindingSeverity, ScanStatus } from './api';

export function scanBadgeVariant(status: ScanStatus): 'success' | 'warning' | 'error' {
  if (status === 'PASS') return 'success';
  if (status === 'WARN') return 'warning';
  return 'error';
}

export function scanStatusLabel(status: ScanStatus): string {
  if (status === 'PASS') return 'Passed';
  if (status === 'WARN') return 'Needs review';
  return 'Blocked';
}

export function severityLabel(severity: FindingSeverity): string {
  return severity.charAt(0).toUpperCase() + severity.slice(1);
}

export function quotaPercent(used: number, cap: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(cap) || cap <= 0) return 0;
  return Math.min(100, Math.max(0, (used / cap) * 100));
}
