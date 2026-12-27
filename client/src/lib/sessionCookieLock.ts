/**
 * Orders cherri_session cookie writes across tabs.
 *
 * The HttpOnly session cookie is shared by every tab, but each tab only
 * serialized its own requests. A stale sign-in cleanup in one tab could
 * therefore clear the cookie set by a newer sign-in in another tab.
 *
 * Prefer the Web Locks API, which is shared across tabs of the same origin.
 * When it is unavailable, fall back to a short localStorage lease.
 */

export const SESSION_COOKIE_LOCK = 'cherri_session_cookie';
export const SESSION_COOKIE_LEASE_KEY = 'cherri_session_cookie_lease';
export const MANUAL_SIGN_IN_GEN_KEY = 'cherri_manual_sign_in_gen';

const LEASE_MS = 15_000;
const WAIT_MS = 20_000;

type LockManagerLike = {
  request: <T>(name: string, callback: () => Promise<T> | T) => Promise<T>;
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readLease(storage: Storage): { owner: string; expires: number } | null {
  try {
    const raw = storage.getItem(SESSION_COOKIE_LEASE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { owner?: string; expires?: number };
    if (!parsed || typeof parsed.owner !== 'string' || typeof parsed.expires !== 'number') return null;
    return { owner: parsed.owner, expires: parsed.expires };
  } catch {
    return null;
  }
}

async function withStorageLease<T>(storage: Storage, fn: () => Promise<T>): Promise<T> {
  const owner = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const started = Date.now();
  let held = false;
  while (Date.now() - started < WAIT_MS) {
    const now = Date.now();
    const current = readLease(storage);
    if (!current || current.expires <= now) {
      try {
        storage.setItem(SESSION_COOKIE_LEASE_KEY, JSON.stringify({ owner, expires: now + LEASE_MS }));
        const confirmed = readLease(storage);
        if (confirmed?.owner === owner) {
          held = true;
          break;
        }
      } catch {
        break;
      }
    }
    await delay(25);
  }
  try {
    return await fn();
  } finally {
    if (held) {
      try {
        const confirmed = readLease(storage);
        if (confirmed?.owner === owner) storage.removeItem(SESSION_COOKIE_LEASE_KEY);
      } catch {
        /* lease expires on its own */
      }
    }
  }
}

export async function withSessionCookieLock<T>(
  fn: () => Promise<T>,
  options?: { locks?: LockManagerLike | null; storage?: Storage | null },
): Promise<T> {
  const locks =
    options && 'locks' in options
      ? options.locks
      : typeof navigator !== 'undefined'
        ? ((navigator as Navigator & { locks?: LockManagerLike }).locks ?? null)
        : null;
  if (locks && typeof locks.request === 'function') {
    return locks.request(SESSION_COOKIE_LOCK, () => fn());
  }
  const storage =
    options && 'storage' in options
      ? options.storage
      : typeof localStorage !== 'undefined'
        ? localStorage
        : null;
  if (!storage) return fn();
  return withStorageLease(storage, fn);
}

export function readManualSignInGen(storage?: Storage | null): number {
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    const raw = store?.getItem(MANUAL_SIGN_IN_GEN_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

export function bumpManualSignInGen(storage?: Storage | null): number {
  const next = readManualSignInGen(storage) + 1;
  try {
    const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
    store?.setItem(MANUAL_SIGN_IN_GEN_KEY, String(next));
  } catch {
    /* in-memory counter still advances for this tab */
  }
  return next;
}
