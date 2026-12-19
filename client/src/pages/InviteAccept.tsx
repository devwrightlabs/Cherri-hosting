import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { extractApiError, invitesApi } from '../lib/api';
import { useToast } from '../components/ui/Toast';

export default function InviteAccept() {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const { success, error: toastError } = useToast();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function handleAccept(): Promise<void> {
    if (!token) return;
    setBusy(true);
    try {
      const res = await invitesApi.accept(token);
      const projectId = (res.data as { projectId: string }).projectId;
      setDone(true);
      success('Invite accepted');
      navigate(`/projects/${projectId}`);
    } catch (err) {
      toastError(extractApiError(err, 'Could not accept this invite.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell>
      <Card>
        <h1 className="text-xl font-bold text-ink font-display">Project invite</h1>
        <p className="text-sm text-ink-mut mt-2 leading-relaxed">
          Accept to join this project with the role you were given. You must be signed in
          with the Pi username the invite was sent to.
        </p>
        <Button
          className="w-full mt-5"
          isLoading={busy}
          disabled={done}
          onClick={() => void handleAccept()}
        >
          {done ? 'Joined' : 'Accept invite'}
        </Button>
      </Card>
    </AppShell>
  );
}
