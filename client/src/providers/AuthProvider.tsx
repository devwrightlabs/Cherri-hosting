import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { User, PiAuthResult, PiPaymentDTO } from '../types';
import { authApi, paymentsApi } from '../lib/api';
import { usePiSDK } from './PiSDKProvider';
import { getEnv } from '../lib/piEnv';
import {
  isLikelyPiBrowser,
  OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS,
  PI_BROWSER_SIGNIN_HINT_MS,
  PI_BROWSER_SIGNIN_RELEASE_MS,
  OPEN_IN_PI_BROWSER_MESSAGE,
  PI_BROWSER_SLOW_HINT,
  PI_BROWSER_RELEASED_MESSAGE,
} from '../lib/piBrowserEnv';
import { createPiAuthCoordinator, type AuthCall } from '../lib/piAuthCoordinator';
import {
  EXPLICIT_SIGN_OUT_KEY,
  clearExplicitSignOut,
  hasExplicitSignOut,
  markExplicitSignOut,
  shouldAutoSignIn,
  SIGN_OUT_FAILED_MESSAGE,
} from '../lib/explicitSignOut';
import {
  bumpManualSignInGen,
  readManualSignInGen,
  withSessionCookieLock,
} from '../lib/sessionCookieLock';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  sessionError?: boolean;
  isLoading: boolean;
  /** Non-destructive / fallback notice while or after a sign-in attempt. */
  signInNotice: string | null;
  /** True when signInNotice asks the visitor to open the app in Pi Browser. */
  signInNeedsPiBrowser: boolean;
  signIn: (opts?: { silent?: boolean }) => Promise<void>;
  /** Error from the last sign-out attempt (server session could not be cleared). */
  signOutError?: string | null;
  /** True while the server sign-out request is pending. */
  isSigningOut?: boolean;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function handleIncompletePayment(payment: PiPaymentDTO) {
  paymentsApi.verify(payment.identifier, getEnv()).catch((err: unknown) => {
    console.warn(
      'Could not recover incomplete Pi payment:',
      payment.identifier,
      err instanceof Error ? err.message : err,
    );
  });
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { state: sdkState } = usePiSDK();

  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(
    () => localStorage.getItem('pi_access_token'),
  );
  // Start in the loading state when a stored token exists so ProtectedRoute
  // waits for /auth/me instead of treating the first paint as signed-out.
  const [isLoading, setIsLoading] = useState(
    () => Boolean(localStorage.getItem('pi_access_token')),
  );
  const [sessionError, setSessionError] = useState(false);
  const [signInNotice, setSignInNotice] = useState<string | null>(null);
  const [signInNeedsPiBrowser, setSignInNeedsPiBrowser] = useState(false);

  // Monotonic id of the newest interactive/silent sign-in attempt. Results from
  // older attempts (e.g. a Pi SDK promise that resolves after our timeout) are
  // ignored unless no newer attempt exists, so late responses never create
  // duplicate sessions or overwrite a newer one.
  const attemptSeq = useRef(0);
  const signedInRef = useRef(false);
  const noticeTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  // Calls whose server exchange is in flight. A reused Pi prompt resolves for
  // every waiter (silent + retry), so only the first waiter may exchange it.
  const exchanging = useRef<Set<number>>(new Set());
  // Tracks in-flight Pi.authenticate() calls so an inside-Pi-Browser retry can
  // reuse a still-pending call instead of opening a second prompt, while
  // results from abandoned calls or calls started before sign-out stay stale.
  const coordinator = useRef(
    createPiAuthCoordinator({ maxReuseAgeMs: PI_BROWSER_SIGNIN_RELEASE_MS }),
  );
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const signingOutRef = useRef(false);
  // Serializes session-cookie writes: a stale-cookie cleanup and a newer
  // manual sign-in exchange never overlap, so cleanup cannot erase a newer session.
  const cookieOps = useRef<Promise<unknown>>(Promise.resolve());
  // Manual sign-in counter, to detect a newer manual sign-in during cleanup.
  const manualSignInSeq = useRef(0);
  // Set synchronously on explicit sign-out so the auto sign-in effect cannot
  // race ahead of the persisted marker.
  const explicitSignOutRef = useRef(hasExplicitSignOut());

  // Prevent the auto-sign-in from firing more than once per SDK ready event.
  const autoSignInAttempted = useRef(false);

  // Re-hydrate session from stored token on mount.
  useEffect(() => {
    if (!token) return;
    setIsLoading(true);
    authApi
      .me()
      .then((res) => {
        setSessionError(false);
        setUser((res.data as { user: User }).user);
      })
      .catch((err: unknown) => {
        const status = (err as { response?: { status?: number } })?.response?.status;
        if (status === 401) {
          localStorage.removeItem('pi_access_token');
          setToken(null);
          setSessionError(false);
        } else {
          setSessionError(true);
        }
      })
      .finally(() => setIsLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearNoticeTimers = useCallback(() => {
    for (const t of noticeTimers.current) clearTimeout(t);
    noticeTimers.current = [];
  }, []);

  useEffect(() => () => clearNoticeTimers(), [clearNoticeTimers]);

  // Clear a session cookie that a stale sign-in response may have set after an
  // explicit sign-out. Serialized with new session exchanges; skipped if a newer
  // manual sign-in started meanwhile (in this tab or another).
  const scheduleStaleCookieCleanup = useCallback(() => {
    const manualAtCheck = manualSignInSeq.current;
    const genAtCheck = readManualSignInGen();
    const cleanup = cookieOps.current.catch(() => undefined).then(async () => {
      await withSessionCookieLock(async () => {
        if (manualSignInSeq.current !== manualAtCheck) return;
        if (readManualSignInGen() !== genAtCheck) return;
        // Persisted marker is the cross-tab source of truth. A newer manual sign-in elsewhere clears it.
        if (!hasExplicitSignOut()) return;
        if (signedInRef.current) return;
        await authApi.signOut().catch(() => undefined);
      });
    });
    cookieOps.current = cleanup;
  }, []);

  // Cross-tab sync: when another tab signs out explicitly, this tab signs out
  // too and drops any in-flight sign-in. When another tab starts a manual
  // sign-in (marker cleared), this tab stops treating itself as signed out.
  useEffect(() => {
    const adoptRemoteSignIn = (stored: string) => {
      if (!stored || hasExplicitSignOut() || signedInRef.current) return;
      explicitSignOutRef.current = false;
      signedInRef.current = true;
      setToken(stored);
      setIsLoading(true);
      authApi
        .me()
        .then((res) => {
          if (hasExplicitSignOut()) return;
          setSessionError(false);
          setUser((res.data as { user: User }).user);
        })
        .catch((err: unknown) => {
          const status = (err as { response?: { status?: number } })?.response?.status;
          if (status === 401) {
            signedInRef.current = false;
            localStorage.removeItem('pi_access_token');
            setToken(null);
            setUser(null);
          } else {
            setSessionError(true);
          }
        })
        .finally(() => setIsLoading(false));
    };
    const applyRemoteSignOut = () => {
      explicitSignOutRef.current = true;
      attemptSeq.current += 1;
      coordinator.current.invalidate();
      signedInRef.current = false;
      autoSignInAttempted.current = true;
      localStorage.removeItem('pi_access_token');
      setToken(null);
      setUser(null);
      setSignInNotice(null);
      setSignInNeedsPiBrowser(false);
      clearNoticeTimers();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === EXPLICIT_SIGN_OUT_KEY) {
        if (e.newValue === '1') applyRemoteSignOut();
        else explicitSignOutRef.current = false;
        return;
      }
      if (e.key === 'pi_access_token' && e.newValue === null && hasExplicitSignOut()) {
        applyRemoteSignOut();
      }
      if (e.key === 'pi_access_token' && e.newValue && !hasExplicitSignOut()) {
        adoptRemoteSignIn(e.newValue);
      }
      if (e.key === null && hasExplicitSignOut()) applyRemoteSignOut();
    };
    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('cherri_auth');
        channel.onmessage = (ev: MessageEvent) => {
          if (ev.data === 'explicit-sign-out') applyRemoteSignOut();
          if (ev.data === 'manual-sign-in') explicitSignOutRef.current = false;
          if (ev.data === 'signed-in') {
            const stored = localStorage.getItem('pi_access_token');
            if (stored && !hasExplicitSignOut()) adoptRemoteSignIn(stored);
          }
        };
      }
    } catch {
      channel = null;
    }
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, [clearNoticeTimers]);

  const broadcastAuth = useCallback((message: 'explicit-sign-out' | 'manual-sign-in' | 'signed-in') => {
    try {
      if (typeof BroadcastChannel === 'undefined') return;
      const ch = new BroadcastChannel('cherri_auth');
      ch.postMessage(message);
      ch.close();
    } catch {
      /* storage events still propagate the persisted marker */
    }
  }, []);

  // Exchange a Pi access token for a Cherri session. Only the newest attempt
  // may complete, and only once, so a late SDK response cannot duplicate or
  // replace a session that a newer attempt already created.
  const completeSignIn = useCallback(
    async (authResult: PiAuthResult, call: AuthCall): Promise<boolean> => {
      // A sign-out in ANY tab persists the explicit sign-out marker. Check it
      // before accepting any sign-in result, including results from calls that
      // started before that sign-out in this tab.
      const signedOutElsewhere = () => explicitSignOutRef.current || hasExplicitSignOut();
      if (coordinator.current.isStale(call) || signedOutElsewhere()) {
        if (signedOutElsewhere() && !signedInRef.current) scheduleStaleCookieCleanup();
        return false;
      }
      if (signedInRef.current) return false;
      if (exchanging.current.has(call.id)) return false;
      exchanging.current.add(call.id);
      const { accessToken } = authResult;
      if (!accessToken) throw new Error('Pi authentication failed');
      let res: Awaited<ReturnType<typeof authApi.signIn>>;
      try {
        // Wait for any pending stale-cookie cleanup before creating a session.
        await cookieOps.current.catch(() => undefined);
        if (coordinator.current.isStale(call) || signedInRef.current || signedOutElsewhere()) {
          exchanging.current.delete(call.id);
          if (signedOutElsewhere() && !signedInRef.current) scheduleStaleCookieCleanup();
          return false;
        }
        // Hold the cross-tab cookie lock until this exchange and its stale
        // check finish, so another tab's cleanup cannot clear a newer cookie
        // and this response cannot land after a newer sign-in in another tab.
        const locked = await withSessionCookieLock(async () => {
          if (coordinator.current.isStale(call) || signedInRef.current || signedOutElsewhere()) {
            return { skipped: true as const, response: null };
          }
          const response = await authApi.signIn(accessToken);
          const staleAfter =
            coordinator.current.isStale(call) || signedInRef.current || signedOutElsewhere();
          if (
            staleAfter &&
            (coordinator.current.isStale(call) || signedOutElsewhere()) &&
            signedOutElsewhere() &&
            !signedInRef.current
          ) {
            await authApi.signOut().catch(() => undefined);
          }
          return { skipped: staleAfter, response };
        });
        if (locked.skipped || !locked.response) {
          exchanging.current.delete(call.id);
          return false;
        }
        res = locked.response;
      } catch (err) {
        // Allow a later retry of this same call only if the exchange failed.
        exchanging.current.delete(call.id);
        throw err;
      }
      // Re-check after the server round trip: a sign-out or newer call may
      // have happened while the exchange was in flight.
      if (coordinator.current.isStale(call) || signedInRef.current || signedOutElsewhere()) {
        // The stale exchange may still have set the cherri_session cookie. If an
        // explicit sign-out (in this tab or another) is in effect and no newer
        // manual sign-in has started since, clear the cookie again.
        if (
          (coordinator.current.isStale(call) || signedOutElsewhere()) &&
          signedOutElsewhere() &&
          !signedInRef.current
        ) {
          scheduleStaleCookieCleanup();
        }
        return false;
      }
      const sessionToken = (res.data as { sessionToken: string; user: User }).sessionToken;
      signedInRef.current = true;
      localStorage.setItem('pi_access_token', sessionToken);
      setToken(sessionToken);
      setUser((res.data as { user: User }).user);
      broadcastAuth('signed-in');
      clearNoticeTimers();
      setSignInNotice(null);
      setSignInNeedsPiBrowser(false);
      return true;
    },
    [broadcastAuth, clearNoticeTimers, scheduleStaleCookieCleanup],
  );

  useEffect(() => {
    signedInRef.current = !!user;
  }, [user]);

  const signIn = useCallback(async (opts?: { silent?: boolean }) => {
    if (!window.Pi) throw new Error('Pi SDK not ready');
    const silent = Boolean(opts?.silent);
    const insidePi = isLikelyPiBrowser();
    const pi = window.Pi;
    const coord = coordinator.current;

    // Inside Pi Browser, reuse a still-pending authenticate() call (for
    // example the silent page-load prompt, or a prompt the user has not
    // answered yet) so a retry never opens a second overlapping prompt.
    let call = coord.start(
      () => pi.authenticate(['username'], handleIncompletePayment),
      insidePi,
    );
    const attempt = ++attemptSeq.current;

    if (!silent) {
      // A manual sign-in restores normal behavior, including silent restore later.
      explicitSignOutRef.current = false;
      clearExplicitSignOut();
      manualSignInSeq.current += 1;
      bumpManualSignInGen();
      broadcastAuth('manual-sign-in');
      setSignOutError(null);
      setIsLoading(true);
      setSignInNotice(null);
      setSignInNeedsPiBrowser(false);
    }
    clearNoticeTimers();

    let authResult: PiAuthResult | null = null;

    // Retry up to 3 times with exponential back-off in case the Pi Browser
    // dialog is momentarily unavailable. A reused pending call is awaited once.
    const maxTries = call.reused ? 1 : 3;
    for (let i = 0; i < maxTries; i++) {
      if (i > 0) {
        // Previous try rejected (settled), so this always starts a fresh call.
        call = coord.start(
          () => pi.authenticate(['username'], handleIncompletePayment),
          false,
        );
      }
      const thisCall = call;
      const thisPromise = thisCall.promise;
      let timedOutOutside = false;
      let timedOutSilent = false;

      try {
        if (silent) {
          // Silent page-load sign-in: never hang forever. Outside Pi Browser
          // give up after ~6.5s; inside Pi Browser allow the full approval
          // window (60s). Timing out only stops waiting — inside Pi Browser the
          // pending call stays reusable, and a late approval still signs in if
          // nothing newer superseded it and nobody signed out.
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            authResult = await Promise.race([
              thisPromise,
              new Promise<never>((_, reject) => {
                timer = setTimeout(
                  () => {
                    timedOutSilent = true;
                    reject(new Error('Silent Pi sign-in timed out'));
                  },
                  insidePi ? PI_BROWSER_SIGNIN_RELEASE_MS : OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS,
                );
              }),
            ]);
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        } else if (!insidePi) {
          // Outside Pi Browser: the SDK can hang forever. Give it ~6.5s, then
          // recover the UI. A late success is still honoured if no newer
          // attempt started and nobody is signed in yet.
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            authResult = await Promise.race([
              thisPromise,
              new Promise<never>((_, reject) => {
                timer = setTimeout(() => {
                  timedOutOutside = true;
                  reject(new Error(OPEN_IN_PI_BROWSER_MESSAGE));
                }, OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS);
              }),
            ]);
          } finally {
            if (timer !== undefined) clearTimeout(timer);
          }
        } else {
          // Inside Pi Browser / sandbox: never abort the prompt on a short
          // timer. After 8s show a non-destructive hint; after 60s release the
          // button so the user can retry, while the original request keeps
          // running and still signs in if approved late.
          noticeTimers.current.push(
            setTimeout(() => {
              if (attempt === attemptSeq.current && !signedInRef.current) {
                setSignInNotice(PI_BROWSER_SLOW_HINT);
              }
            }, PI_BROWSER_SIGNIN_HINT_MS),
            setTimeout(() => {
              if (attempt === attemptSeq.current && !signedInRef.current) {
                setIsLoading(false);
                setSignInNotice(PI_BROWSER_RELEASED_MESSAGE);
              }
            }, PI_BROWSER_SIGNIN_RELEASE_MS),
          );
          authResult = await thisPromise;
        }
        break;
      } catch (err) {
        if (timedOutSilent || timedOutOutside) {
          thisPromise
            .then((late) => completeSignIn(late, thisCall))
            .catch(() => undefined);
        }
        if (timedOutSilent) throw err;
        if (timedOutOutside) {
          setIsLoading(false);
          setSignInNotice(OPEN_IN_PI_BROWSER_MESSAGE);
          setSignInNeedsPiBrowser(true);
          throw err;
        }
        if (i === maxTries - 1) {
          clearNoticeTimers();
          if (!silent) {
            setIsLoading(false);
            if (!insidePi) {
              // Outside Pi Browser a rejected SDK call also means "use Pi Browser".
              setSignInNotice(OPEN_IN_PI_BROWSER_MESSAGE);
              setSignInNeedsPiBrowser(true);
              throw new Error(OPEN_IN_PI_BROWSER_MESSAGE);
            }
          }
          throw err;
        }
        await new Promise((r) => setTimeout(r, 1_000 * Math.pow(2, i)));
        // During the back-off the user may have signed out, or tapped Sign in
        // and opened a newer prompt. Starting a fresh retry then would adopt
        // the new sign-out epoch (signing the user back in) or abandon the
        // user's newer prompt. Stop this loop instead.
        if (coord.isStale(thisCall)) {
          if (!silent && attempt === attemptSeq.current) setIsLoading(false);
          return;
        }
      }
    }

    if (!authResult) {
      if (!silent) setIsLoading(false);
      throw new Error('Pi authentication failed');
    }

    try {
      await completeSignIn(authResult, call);
    } finally {
      clearNoticeTimers();
      if (!silent && attempt === attemptSeq.current) setIsLoading(false);
    }
  }, [broadcastAuth, clearNoticeTimers, completeSignIn]);

  // Auto-trigger authentication the moment the SDK is ready and no session
  // exists. Inside Pi Browser this immediately raises the native permission
  // dialog (username scope). Outside Pi Browser the call fails silently and
  // the user can sign in manually via the button.
  useEffect(() => {
    if (
      !shouldAutoSignIn({
        sdkReady: sdkState === 'ready',
        hasToken: Boolean(token),
        alreadyAttempted: autoSignInAttempted.current,
        explicitSignOut: explicitSignOutRef.current || hasExplicitSignOut(),
      })
    )
      return;
    autoSignInAttempted.current = true;
    signIn({ silent: true }).catch(() => {
      // Failure is expected outside Pi Browser — reset so the button works.
      autoSignInAttempted.current = false;
    });
  }, [sdkState, token, signIn]);

  const signOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setIsSigningOut(true);
    setSignOutError(null);
    // Invalidate in-flight sign-ins BEFORE awaiting the server, so a sign-in
    // that resolves while sign-out is pending cannot sign the user back in.
    attemptSeq.current += 1;
    coordinator.current.invalidate();
    // Clear the server session (HttpOnly cherri_session cookie). If that
    // fails, keep the user signed in and say so, rather than showing a
    // signed-out screen while the server session is still valid.
    try {
      await authApi.signOut();
    } catch {
      setSignOutError(SIGN_OUT_FAILED_MESSAGE);
      return;
    } finally {
      signingOutRef.current = false;
      setIsSigningOut(false);
    }
    localStorage.removeItem('pi_access_token');
    explicitSignOutRef.current = true;
    markExplicitSignOut();
    setToken(null);
    setUser(null);
    signedInRef.current = false;
    // Invalidate again so a sign-in started while sign-out was pending is stale too.
    attemptSeq.current += 1;
    coordinator.current.invalidate();
    setSignInNotice(null);
    setSignInNeedsPiBrowser(false);
    // Do not let the silent auto sign-in fire again after an explicit sign-out.
    autoSignInAttempted.current = true;
    broadcastAuth('explicit-sign-out');
  }, [broadcastAuth]);

  const refreshUser = useCallback(async () => {
    if (!token) return;
    try {
      const res = await authApi.me();
      setSessionError(false);
      setUser((res.data as { user: User }).user);
    } catch {
      // Keep existing user state on transient refresh failure.
    }
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: !!user,
        isLoading: isLoading || (!!token && !user && !sessionError),
        signInNotice,
        signInNeedsPiBrowser,
        signIn,
        signOut,
        signOutError,
        isSigningOut,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
