/** Client feature-flag helpers. Fail closed: unknown flags are off. */

export type FeatureFlagMap = Record<string, boolean>;

export interface PublicFeaturesResponse {
  flags: FeatureFlagMap;
  degraded: boolean;
  updatedAt: string;
}

export const FEATURE_ADMIN_TOKEN_KEY = 'cherri_feature_admin_token';

export function normalizePublicFeatures(input: unknown): PublicFeaturesResponse {
  if (!input || typeof input !== 'object') {
    return { flags: {}, degraded: true, updatedAt: new Date(0).toISOString() };
  }
  const obj = input as Record<string, unknown>;
  const flags: FeatureFlagMap = {};
  if (obj.flags && typeof obj.flags === 'object' && !Array.isArray(obj.flags)) {
    for (const [key, value] of Object.entries(obj.flags as Record<string, unknown>)) {
      flags[key] = value === true;
    }
  }
  return {
    flags,
    degraded: obj.degraded === true,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString(),
  };
}

export function isFlagOn(flags: FeatureFlagMap, key: string, degraded = false): boolean {
  if (degraded) return false;
  return flags[key] === true;
}

export function readStoredAdminToken(): string {
  try {
    return sessionStorage.getItem(FEATURE_ADMIN_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function storeAdminToken(token: string): void {
  try {
    if (token) sessionStorage.setItem(FEATURE_ADMIN_TOKEN_KEY, token);
    else sessionStorage.removeItem(FEATURE_ADMIN_TOKEN_KEY);
  } catch {
    // sessionStorage may be unavailable; keep token in React state only.
  }
}
