import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import Skeleton from '../components/ui/Skeleton';
import { extractApiError, invitesApi } from '../lib/api';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../providers/AuthProvider';
import { rememberAuthRedirect } from '../lib/authRedirect';

export default function InviteAccept() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const { isAuthenticated, isLoading, signIn } = useAuth();
  const [busy, setBusy] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  async function handleSignIn(): Promise<void> {
    if (token) rememberAuthRedirect(`/invites/${token}`);
    setSigningIn(true);
    setError('');
    try {
      await signIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign in with Pi.');
    } finally {
      setSigningIn(false);
    }
  }

  async function handleAccept(): Promise<void> {
    if (!token) return;
    setBusy(true);
    setError('');
    try {
      const res = await invitesApi.accept(token);
      const projectId = (res.data as { projectId: string }).projectId;
      setDone(true);
      success('Invite accepted');
      navigate(`/projects/${projectId}`);
    } catch (err) {
      const message = extractApiError(err, 'Could not accept this invite.');
      setError(message);
      toastError(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <div className="mx-auto w-full max-w-screen-sm overflow-x-hidden">
        <Card>
          <h1 className="text-xl font-bold text-ink font-display">Project invite</h1>
          {isLoading ? (
            <div className="mt-4 space-y-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            <>
              <p className="text-sm text-ink-mut mt-2 leading-relaxed">
                Accept to join this project with the role you were given. You must be signed in
                with the Pi username the invite was sent to.
              </p>
              {error && (
                <div role="alert" className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-300">
                  <p>{error} Your invite link is still valid.</p>
                  <button
                    type="button"
                    className="mt-2 inline-flex min-h-[44px] items-center text-sm font-medium underline"
                    onClick={() => {
                      setError('');
                      if (!isAuthenticated) void handleSignIn();
                    }}
                  >
                    Try again
                  </button>
                </div>
              )}
              {!isAuthenticated ? (
                <Button
                  className="w-full mt-5"
                  isLoading={signingIn}
                  onClick={() => void handleSignIn()}
                >
                  Sign in with Pi
                </Button>
              ) : (
                <Button
                  className="w-full mt-5"
                  isLoading={busy}
                  disabled={done}
                  onClick={() => void handleAccept()}
                >
                  {done ? 'Joined' : 'Accept invite'}
                </Button>
              )}
            </>
          )}
        </Card>
      </div>
    </AppShell>
  );
}
