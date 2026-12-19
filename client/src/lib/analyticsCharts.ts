/** Pure helpers for SVG analytics charts. No fabricated values. */

export function chartMax(values: number[]): number {
  const max = values.reduce((acc, n) => (n > acc ? n : acc), 0);
  return max > 0 ? max : 1;
}

export function sparklinePoints(
  values: number[],
  width: number,
  height: number,
  pad = 4,
): string {
  if (values.length === 0) return '';
  const max = chartMax(values);
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  return values
    .map((v, i) => {
      const x = pad + (values.length === 1 ? innerW / 2 : (i / (values.length - 1)) * innerW);
      const y = pad + innerH - (Math.max(0, v) / max) * innerH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export function nearestIndex(clientX: number, rectLeft: number, rectWidth: number, count: number): number {
  if (count <= 1) return 0;
  const ratio = Math.min(1, Math.max(0, (clientX - rectLeft) / Math.max(1, rectWidth)));
  return Math.round(ratio * (count - 1));
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function formatUptime(pct: number | null | undefined): string {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) return '—';
  return `${pct.toFixed(2)}%`;
}

export function roleLabel(role: string): string {
  if (role === 'ADMIN') return 'Admin';
  if (role === 'DEPLOYER') return 'Deployer';
  return 'Viewer';
}

export function canDeploy(role?: string | null): boolean {
  return role === 'DEPLOYER' || role === 'ADMIN';
}

export function canAdmin(role?: string | null): boolean {
  return role === 'ADMIN';
}
