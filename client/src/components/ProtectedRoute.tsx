import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import Skeleton from './ui/Skeleton';
import ErrorState from './ui/ErrorState';
import { rememberAuthRedirect } from '../lib/authRedirect';
import SignInPrompt from './SignInPrompt';

/** Gated routes that show an in-place sign-in prompt instead of bouncing to the landing page. */
const PROMPT_ROUTES = new Set(['/templates', '/deploy']);

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, refreshUser, token } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <main id="main" tabIndex={-1} className="block min-h-[100dvh] bg-surface-950 px-4 py-8">
        <div className="mx-auto w-full max-w-[430px] space-y-4">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </main>
    );
  }

  if (!isAuthenticated && token) {
    return (
      <main id="main" tabIndex={-1} className="block min-h-[100dvh] bg-surface-950 px-4 py-8">
        <div className="mx-auto w-full max-w-[430px]">
          <ErrorState
            title="Could not restore your session"
            message="Cherri could not confirm your sign-in just now."
            onRetry={() => void refreshUser()}
          />
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    rememberAuthRedirect(returnTo);
    const path = location.pathname.replace(/\/+$/, '') || '/';
    if (PROMPT_ROUTES.has(path)) {
      return <SignInPrompt />;
    }
    return <Navigate to={`/?redirect=${encodeURIComponent(returnTo)}`} replace />;
  }

  return <>{children}</>;
}
