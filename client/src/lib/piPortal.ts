/** Client helpers for the Pi Portal setup panel. */

export const DEVELOP_PI_URL = 'https://develop.pi';

export function hostedSiteUrl(origin: string, projectId: string): string {
  const base = origin.replace(/\/$/, '');
  // Vite's default API origin is empty in production (same host). In local
  // development the API lives on :4000, so prefer that when the page is on :5000.
  const resolved =
    !base && typeof window !== 'undefined' && window.location.port === '5000'
      ? 'http://localhost:4000'
      : base;
  return `${resolved}/hosted/${encodeURIComponent(projectId)}/`;
}

export function hostedValidationKeyUrl(origin: string, projectId: string): string {
  return `${hostedSiteUrl(origin, projectId)}validation-key.txt`;
}

export function isPlausibleValidationKey(raw: string): boolean {
  const key = raw.replace(/^\uFEFF/, '').trim();
  return /^[A-Za-z0-9_-]{20,512}$/.test(key);
}
