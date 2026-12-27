/**
 * Explicit sign-out marker.
 *
 * After the user taps Sign out, the silent page-load Pi sign-in must not sign
 * them straight back in — including after a reload. The marker is persisted in
 * localStorage and cleared when the user manually starts a sign-in.
 */
export const EXPLICIT_SIGN_OUT_KEY = 'cherri_explicit_sign_out';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function store(s?: Store): Store | null {
  if (s) return s;
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function markExplicitSignOut(s?: Store): void {
  try {
    store(s)?.setItem(EXPLICIT_SIGN_OUT_KEY, '1');
  } catch {
    /* storage unavailable: in-memory guard still applies for this page */
  }
}

export function clearExplicitSignOut(s?: Store): void {
  try {
    store(s)?.removeItem(EXPLICIT_SIGN_OUT_KEY);
  } catch {
    /* ignore */
  }
}

export function hasExplicitSignOut(s?: Store): boolean {
  try {
    return store(s)?.getItem(EXPLICIT_SIGN_OUT_KEY) === '1';
  } catch {
    return false;
  }
}

/** Silent auto sign-in is allowed only when the user has not explicitly signed out. */
export function shouldAutoSignIn(args: { sdkReady: boolean; hasToken: boolean; alreadyAttempted: boolean; explicitSignOut: boolean }): boolean {
  return args.sdkReady && !args.hasToken && !args.alreadyAttempted && !args.explicitSignOut;
}

export const SIGN_OUT_FAILED_MESSAGE =
  'Could not sign out. Your session is still active on this device. Check your connection and try again.';
