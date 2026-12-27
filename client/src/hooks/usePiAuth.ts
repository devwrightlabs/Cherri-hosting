import { useState, useCallback } from 'react';
import { useAuth } from '../providers/AuthProvider';

interface UsePiAuthReturn {
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
  /** Notice from the auth provider (slow Pi prompt hint, or Pi Browser fallback). */
  notice: string | null;
  needsPiBrowser: boolean;
  signIn: () => Promise<void>;
  signOut: () => void;
}

export function usePiAuth(): UsePiAuthReturn {
  const { isAuthenticated, isLoading, signIn: contextSignIn, signOut, signInNotice, signInNeedsPiBrowser } = useAuth();
  const [error, setError] = useState<string | null>(null);

  const signIn = useCallback(async () => {
    setError(null);
    try {
      await contextSignIn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed';
      setError(msg);
    }
  }, [contextSignIn]);

  return { isAuthenticated, isLoading, error, notice: signInNotice ?? null, needsPiBrowser: Boolean(signInNeedsPiBrowser), signIn, signOut };
}
