/** View helpers for the .pi readiness scorecard. Pure and UI-agnostic. */

export function scoreTone(score: number): 'live' | 'amber' | 'red' {
  if (score >= 80) return 'live';
  if (score >= 45) return 'amber';
  return 'red';
}

export function scoreRingOffset(score: number, circumference: number): number {
  const clamped = Math.min(100, Math.max(0, score));
  return circumference - (clamped / 100) * circumference;
}

export function formatOrganicCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  return String(Math.floor(value));
}
