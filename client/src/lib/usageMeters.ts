/** Integer-friendly quota helpers for usage meters. */

export type MeterTone = 'ok' | 'warn' | 'cap';

export function meterPercent(used: string | number, cap: string | number): number {
  const u = typeof used === 'string' ? Number(used) : used;
  const c = typeof cap === 'string' ? Number(cap) : cap;
  if (!Number.isFinite(u) || u <= 0) return 0;
  if (!Number.isFinite(c) || c <= 0) return 100;
  return Math.floor((u * 100) / c);
}

export function meterTone(percent: number): MeterTone {
  if (percent >= 100) return 'cap';
  if (percent >= 80) return 'warn';
  return 'ok';
}

export function formatMicroPi(micro: string | number | bigint): string {
  const value = typeof micro === 'bigint' ? micro : BigInt(String(micro || '0'));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 1_000_000n;
  const frac = abs % 1_000_000n;
  const sign = negative ? '-' : '';
  if (frac === 0n) return `${sign}${whole.toString()}`;
  return `${sign}${whole.toString()}.${frac.toString().padStart(6, '0').replace(/0+$/, '')}`;
}
