import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../providers/AuthProvider';
import Skeleton from './ui/Skeleton';
import ErrorState from './ui/ErrorState';
import { rememberAuthRedirect } from '../lib/authRedirect';

export default function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, refreshUser, token } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="min-h-[100dvh] bg-surface-950 px-4 py-8">
        <div className="mx-auto w-full max-w-screen-sm space-y-4">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </div>
    );
  }

  if (!isAuthenticated && token) {
    return (
      <div className="min-h-[100dvh] bg-surface-950 px-4 py-8">
        <div className="mx-auto w-full max-w-screen-sm">
          <ErrorState
            title="Could not restore your session"
            message="Cherri could not confirm your sign-in just now."
            onRetry={() => void refreshUser()}
          />
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    const returnTo = `${location.pathname}${location.search}`;
    rememberAuthRedirect(returnTo);
    return <Navigate to={`/?redirect=${encodeURIComponent(returnTo)}`} replace />;
  }

  return <>{children}</>;
}
