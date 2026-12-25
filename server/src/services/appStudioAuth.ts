/**
 * Pi Platform login verification (Pi Developer Portal / sandbox.minepi.com path).
 *
 * The browser sends only a Pi accessToken. Cherri verifies it server-side with
 * the Pi Platform API: GET https://api.minepi.com/v2/me
 * (Authorization: Bearer <accessToken>). Only the uid/username Pi returns are
 * trusted; browser-supplied identity fields are never used.
 *
 * The Pi API base is configurable for tests via PI_PLATFORM_ME_URL (full URL),
 * PI_API_URL, or PI_PLATFORM_API_URL (base, default https://api.minepi.com).
 */

export const DEFAULT_PI_API_BASE = 'https://api.minepi.com';

export function piPlatformMeUrl(): string {
  const explicit = process.env.PI_PLATFORM_ME_URL?.trim();
  if (explicit) return explicit;
  const base = (
    process.env.PI_API_URL?.trim() ||
    process.env.PI_PLATFORM_API_URL?.trim() ||
    DEFAULT_PI_API_BASE
  ).replace(/\/+$/, '');
  if (base.endsWith('/v2/me')) return base;
  if (base.endsWith('/v2')) return `${base}/me`;
  return `${base}/v2/me`;
}

export interface AppStudioUser {
  uid: string;
  username: string;
}

export interface AppStudioLoginResult {
  sessionToken: string;
  user: AppStudioUser;
}

export type AppStudioLoginFn = (accessToken: string) => Promise<AppStudioLoginResult>;

/** Thrown when Pi rejects the token or returns no usable identity. Maps to HTTP 401. */
export class PiIdentityError extends Error {
  status = 401;
  constructor(message: string) {
    super(message);
    this.name = 'PiIdentityError';
  }
}

async function livePiPlatformLogin(accessToken: string): Promise<AppStudioLoginResult> {
  if (!accessToken) throw new PiIdentityError('accessToken is required');
  let response: Response;
  try {
    response = await fetch(piPlatformMeUrl(), {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    throw new PiIdentityError('Pi identity verification failed (Pi /v2/me unreachable)');
  }
  if (response.status !== 200) {
    throw new PiIdentityError(`Pi identity verification failed (Pi /v2/me HTTP ${response.status})`);
  }
  let body: { uid?: unknown; username?: unknown } | null;
  try {
    body = (await response.json()) as { uid?: unknown; username?: unknown };
  } catch {
    throw new PiIdentityError('Pi identity verification failed (Pi /v2/me returned invalid JSON)');
  }
  const uid = body?.uid;
  const username = body?.username;
  if (typeof uid !== 'string' || !uid.trim() || typeof username !== 'string' || !username.trim()) {
    throw new PiIdentityError('Pi identity verification failed (Pi /v2/me response missing uid/username)');
  }
  return {
    // Cherri issues its own signed session; Pi /v2/me returns no session token.
    sessionToken: '',
    user: { uid: uid.trim(), username: username.trim() },
  };
}

let loginFn: AppStudioLoginFn = livePiPlatformLogin;

export function exchangeAccessToken(accessToken: string): Promise<AppStudioLoginResult> {
  return loginFn(accessToken);
}

/** Test seam — never used in production. */
export function __setAppStudioLoginFn(fn: AppStudioLoginFn | null): void {
  loginFn = fn ?? livePiPlatformLogin;
}
