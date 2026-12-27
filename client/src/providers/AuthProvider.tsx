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
  signOut: () => void;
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

  // Exchange a Pi access token for a Cherri session. Only the newest attempt
  // may complete, and only once, so a late SDK response cannot duplicate or
  // replace a session that a newer attempt already created.
  const completeSignIn = useCallback(
    async (authResult: PiAuthResult, attempt: number): Promise<boolean> => {
      if (attempt !== attemptSeq.current) return false;
      if (signedInRef.current) return false;
      const { accessToken } = authResult;
      if (!accessToken) throw new Error('Pi authentication failed');
      const res = await authApi.signIn(accessToken);
      if (attempt !== attemptSeq.current || signedInRef.current) return false;
      const sessionToken = (res.data as { sessionToken: string; user: User }).sessionToken;
      signedInRef.current = true;
      localStorage.setItem('pi_access_token', sessionToken);
      setToken(sessionToken);
      setUser((res.data as { user: User }).user);
      clearNoticeTimers();
      setSignInNotice(null);
      setSignInNeedsPiBrowser(false);
      return true;
    },
    [clearNoticeTimers],
  );

  useEffect(() => {
    signedInRef.current = !!user;
  }, [user]);

  const signIn = useCallback(async (opts?: { silent?: boolean }) => {
    if (!window.Pi) throw new Error('Pi SDK not ready');
    const attempt = ++attemptSeq.current;
    const silent = Boolean(opts?.silent);
    const insidePi = isLikelyPiBrowser();
    if (!silent) {
      setIsLoading(true);
      setSignInNotice(null);
      setSignInNeedsPiBrowser(false);
    }
    clearNoticeTimers();

    let authResult: PiAuthResult | null = null;
    let timedOutOutside = false;

    // Retry up to 3 times with exponential back-off in case the Pi Browser
    // dialog is momentarily unavailable.
    for (let i = 0; i < 3; i++) {
      // Login requests username only. Payments scope is requested later by
      // the payment flow. Pi.init() is fully awaited before this point.
      const authPromise = Promise.resolve(
        window.Pi.authenticate(['username'], handleIncompletePayment),
      );
      // Swallow a late rejection so an abandoned attempt never surfaces as an
      // unhandled promise rejection.
      authPromise.catch(() => undefined);

      try {
        if (!insidePi && !silent) {
          // Outside Pi Browser: the SDK can hang forever. Give it ~6.5s, then
          // recover the UI. A late success is still honoured if no newer
          // attempt started and nobody is signed in yet.
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            authResult = await Promise.race([
              authPromise,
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
        } else if (!silent) {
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
          authResult = await authPromise;
        } else {
          authResult = await authPromise;
        }
        break;
      } catch (err) {
        if (timedOutOutside) {
          authPromise
            .then((late) => completeSignIn(late, attempt))
            .catch(() => undefined);
          setIsLoading(false);
          setSignInNotice(OPEN_IN_PI_BROWSER_MESSAGE);
          setSignInNeedsPiBrowser(true);
          throw err;
        }
        if (i === 2) {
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
      }
    }

    if (!authResult) {
      if (!silent) setIsLoading(false);
      throw new Error('Pi authentication failed');
    }

    try {
      await completeSignIn(authResult, attempt);
    } finally {
      clearNoticeTimers();
      if (!silent && attempt === attemptSeq.current) setIsLoading(false);
    }
  }, [clearNoticeTimers, completeSignIn]);

  // Auto-trigger authentication the moment the SDK is ready and no session
  // exists. Inside Pi Browser this immediately raises the native permission
  // dialog (username scope). Outside Pi Browser the call fails silently and
  // the user can sign in manually via the button.
  useEffect(() => {
    if (sdkState !== 'ready' || token || autoSignInAttempted.current) return;
    autoSignInAttempted.current = true;
    signIn({ silent: true }).catch(() => {
      // Failure is expected outside Pi Browser — reset so the button works.
      autoSignInAttempted.current = false;
    });
  }, [sdkState, token, signIn]);

  const signOut = useCallback(() => {
    localStorage.removeItem('pi_access_token');
    setToken(null);
    setUser(null);
    signedInRef.current = false;
    attemptSeq.current += 1;
    setSignInNotice(null);
    setSignInNeedsPiBrowser(false);
    autoSignInAttempted.current = false;
  }, []);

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
