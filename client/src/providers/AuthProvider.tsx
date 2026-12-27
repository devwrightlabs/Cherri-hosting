import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { User, PiAuthResult, PiPaymentDTO } from '../types';
import { authApi, paymentsApi } from '../lib/api';
import { usePiSDK } from './PiSDKProvider';
import { getEnv } from '../lib/piEnv';
import {
  clearExplicitSignOut,
  hasExplicitSignOut,
  markExplicitSignOut,
  shouldAutoSignIn,
  SIGN_OUT_FAILED_MESSAGE,
} from '../lib/explicitSignOut';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isAuthenticated: boolean;
  sessionError?: boolean;
  isLoading: boolean;
  signIn: (opts?: { silent?: boolean }) => Promise<void>;
  /** Error from the last sign-out attempt (server session could not be cleared). */
  signOutError?: string | null;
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
  const [signOutError, setSignOutError] = useState<string | null>(null);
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

  const signIn = useCallback(async (opts?: { silent?: boolean }) => {
    if (!window.Pi) throw new Error('Pi SDK not ready');
    if (!opts?.silent) {
      // A manual sign-in restores normal behavior, including silent restore later.
      explicitSignOutRef.current = false;
      clearExplicitSignOut();
      setSignOutError(null);
      setIsLoading(true);
    }

    let authResult: PiAuthResult | null = null;

    // Retry up to 3 times with exponential back-off in case the Pi Browser
    // dialog is momentarily unavailable.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        // Login requests username only. Payments scope is requested later by
        // the payment flow. Pi.init() is fully awaited before this point.
        authResult = await window.Pi.authenticate(
          ['username'],
          handleIncompletePayment,
        );
        break;
      } catch (err) {
        if (attempt === 2) throw err;
        await new Promise((r) => setTimeout(r, 1_000 * Math.pow(2, attempt)));
      }
    }

    if (!authResult) throw new Error('Pi authentication failed');

    // Keep ONLY the Pi accessToken. Ignore browser-supplied uid/username.
    const { accessToken } = authResult;

    try {
      const res = await authApi.signIn(accessToken);
      const sessionToken = (res.data as { sessionToken: string; user: User }).sessionToken;
      localStorage.setItem('pi_access_token', sessionToken);
      setToken(sessionToken);
      setUser((res.data as { user: User }).user);
    } finally {
      if (!opts?.silent) setIsLoading(false);
    }
  }, []);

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
    setSignOutError(null);
    // Clear the server session (HttpOnly cherri_session cookie) first. If that
    // fails, keep the user signed in and say so, rather than showing a
    // signed-out screen while the server session is still valid.
    try {
      await authApi.signOut();
    } catch {
      setSignOutError(SIGN_OUT_FAILED_MESSAGE);
      return;
    }
    localStorage.removeItem('pi_access_token');
    explicitSignOutRef.current = true;
    markExplicitSignOut();
    setToken(null);
    setUser(null);
    // Do not let the silent auto sign-in fire again after an explicit sign-out.
    autoSignInAttempted.current = true;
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
        signIn,
        signOut,
        signOutError,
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
