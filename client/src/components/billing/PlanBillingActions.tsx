import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Card from '../ui/Card';
import Button from '../ui/Button';
import { useToast } from '../ui/Toast';
import { useAuth } from '../../providers/AuthProvider';
import { billingApi, subscriptionsApi, extractApiError } from '../../lib/api';

/**
 * Cancel a paid plan, or ask for a refund review.
 * Cancel calls POST /api/subscriptions/cancel.
 * Refund calls POST /api/billing/refund-requests and opens a support ticket.
 * Neither call moves Pi by itself.
 */
export default function PlanBillingActions({ onChanged }: { onChanged?: () => void }) {
  const { user, refreshUser } = useAuth();
  const { success, error: toastError } = useToast();
  const [tier, setTier] = useState<string>(user?.tier ?? 'FREE');
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [ticketId, setTicketId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    subscriptionsApi
      .current()
      .then((res) => {
        const next = (res.data as { user?: { tier?: string } | null }).user?.tier;
        if (active && next) setTier(next);
      })
      .catch(() => {
        /* Fall back to the signed-in profile tier. */
      });
    return () => {
      active = false;
    };
  }, []);

  const paid = tier !== 'FREE';

  const handleCancel = async () => {
    setCancelling(true);
    try {
      await subscriptionsApi.cancel();
      setTier('FREE');
      setConfirmingCancel(false);
      await refreshUser?.();
      onChanged?.();
      success('Plan cancelled. You are on Starter.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not cancel the plan. Please try again.'));
    } finally {
      setCancelling(false);
    }
  };

  const handleRefund = async () => {
    if (reason.trim().length < 10) return;
    setRequesting(true);
    try {
      const res = await billingApi.requestRefund(reason.trim());
      setTicketId(res.data.ticket.id);
      setReason('');
      success('Refund request sent. We will reply on the support ticket.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not send the refund request. Please try again.'));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <Card className="space-y-4">
      <div>
        <h2 className="text-xl font-bold text-ink font-display tracking-tight">Cancel or refund</h2>
        <p className="text-sm text-ink-mut mt-1.5 leading-relaxed">
          Cancelling ends paid access immediately and returns the account to Starter.
          Pi already paid is not returned automatically. A refund request opens a
          support ticket for review.{' '}
          <Link to="/refunds" className="text-gold hover:underline">
            Refund policy
          </Link>
        </p>
      </div>

      {paid && !confirmingCancel && (
        <Button variant="danger" className="w-full justify-center" onClick={() => setConfirmingCancel(true)}>
          Cancel plan
        </Button>
      )}

      {paid && confirmingCancel && (
        <div className="space-y-3 rounded-xl border border-hairline bg-surface-800/60 p-3.5">
          <p className="text-sm text-ink leading-relaxed">
            Cancel now? Paid features stop immediately. This does not refund Pi.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" isLoading={cancelling} onClick={() => void handleCancel()}>
              Confirm cancel
            </Button>
            <Button variant="ghost" disabled={cancelling} onClick={() => setConfirmingCancel(false)}>
              Keep plan
            </Button>
          </div>
        </div>
      )}

      {!paid && (
        <p className="text-sm text-ink-mut">You are on Starter, so there is no paid plan to cancel.</p>
      )}

      <form
        className="space-y-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          void handleRefund();
        }}
      >
        <label htmlFor="refund-reason" className="text-sm font-semibold text-ink">
          Request a refund
        </label>
        <textarea
          id="refund-reason"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="What happened? Include the Pi transaction id if you have it."
          rows={4}
          className="w-full bg-surface-800 border border-surface-600 rounded-xl px-4 py-3 text-ink text-sm placeholder:text-ink-mut/60 focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 resize-y"
        />
        <Button
          type="submit"
          variant="secondary"
          className="w-full justify-center"
          isLoading={requesting}
          disabled={reason.trim().length < 10}
        >
          Submit refund request
        </Button>
      </form>

      {ticketId && (
        <p className="text-xs text-ink-mut">
          Ticket opened.{' '}
          <Link to={`/support/${ticketId}`} className="text-gold hover:underline">
            View it in Support
          </Link>
        </p>
      )}
    </Card>
  );
}
