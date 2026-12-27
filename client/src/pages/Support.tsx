import PiShareBanner from '../components/PiShareBanner';
import { SupportHubContent } from './SupportHub';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import AppShell from '../components/AppShell';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import PageHeader from '../components/ui/PageHeader';
import Skeleton from '../components/ui/Skeleton';
import { useToast } from '../components/ui/Toast';
import { supportApi, extractApiError, type SupportTicket } from '../lib/api';

function statusLabel(status: SupportTicket['status']): string {
  switch (status) {
    case 'OPEN':
      return 'Open';
    case 'AWAITING_OPERATOR':
      return 'Waiting on us';
    case 'AWAITING_USER':
      return 'Waiting on you';
    case 'CLOSED':
      return 'Closed';
    default:
      return status;
  }
}

/** List of the signed-in user's support tickets, with a "new ticket" form. */
export function SupportList() {
  return (
    <AppShell title="Support">
      <SupportHubContent />
      <div className="mt-6">
        <PiShareBanner />
      </div>
    </AppShell>
  );
}

export function SupportDetail() {
  const { id } = useParams<{ id: string }>();
  const { error: toastError, success } = useToast();
  const [ticket, setTicket] = useState<SupportTicket | null>(null);
  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [closing, setClosing] = useState(false);

  const load = () => {
    if (!id) return;
    supportApi
      .get(id)
      .then((res) => setTicket(res.data.ticket))
      .catch((err) => toastError(extractApiError(err, 'Could not load ticket.')));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const handleReply = async () => {
    if (!id || !reply.trim()) return;
    setSending(true);
    try {
      const res = await supportApi.reply(id, reply.trim());
      setTicket(res.data.ticket);
      setReply('');
    } catch (err) {
      toastError(extractApiError(err, 'Could not send reply.'));
    } finally {
      setSending(false);
    }
  };

  const handleClose = async () => {
    if (!id) return;
    setClosing(true);
    try {
      const res = await supportApi.close(id);
      setTicket(res.data.ticket);
      success('Ticket closed');
    } catch (err) {
      toastError(extractApiError(err, 'Could not close ticket.'));
    } finally {
      setClosing(false);
    }
  };

  if (!ticket) {
    return (
      <AppShell>
        <Skeleton className="h-24 w-full" />
      </AppShell>
    );
  }

  const isClosed = ticket.status === 'CLOSED';

  return (
    <AppShell>
      <PageHeader title={ticket.subject} subtitle={statusLabel(ticket.status)} className="animate-fade-in" />

      <div className="space-y-3">
        {ticket.messages.map((m) => (
          <Card
            key={m.id}
            className={m.fromOperator ? 'border-gold/40' : ''}
          >
            <p className="text-[12px] font-semibold uppercase tracking-wide text-ink-mut mb-1.5">
              {m.fromOperator ? 'Cherri Hosting' : 'You'} \u00b7{' '}
              {new Date(m.createdAt).toLocaleString()}
            </p>
            <p className="text-sm text-ink whitespace-pre-wrap">{m.body}</p>
          </Card>
        ))}
      </div>

      {!isClosed && (
        <Card className="space-y-3">
          <textarea
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Write a reply..."
            rows={4}
            className="w-full bg-surface-800 border border-surface-600 rounded-xl px-4 py-3 text-ink text-sm placeholder:text-ink-mut/60 focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 resize-y"
          />
          <div className="flex gap-2">
            <Button isLoading={sending} disabled={!reply.trim()} onClick={() => void handleReply()}>
              Send reply
            </Button>
            <Button variant="ghost" isLoading={closing} onClick={() => void handleClose()}>
              Close ticket
            </Button>
          </div>
        </Card>
      )}
    </AppShell>
  );
}
