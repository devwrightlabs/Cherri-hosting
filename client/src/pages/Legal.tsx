import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import Button from '../components/ui/Button';
import LegalMarkdown from '../components/LegalMarkdown';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../components/ui/Toast';
import { billingApi, extractApiError } from '../lib/api';
import termsSource from '../legal/terms-of-service.md?raw';
import privacySource from '../legal/privacy-policy.md?raw';
import refundSource from '../legal/refund-policy.md?raw';

function LegalNav({ className }: { className?: string }) {
  return (
    <nav className={className} aria-label="Legal">
      <Link to="/terms" className="inline-flex min-h-[44px] items-center underline">
        Terms
      </Link>
      <Link to="/privacy" className="inline-flex min-h-[44px] items-center underline">
        Privacy
      </Link>
      <Link to="/refunds" className="inline-flex min-h-[44px] items-center underline">
        Refunds
      </Link>
    </nav>
  );
}

function DraftBanner() {
  return (
    <div
      role="status"
      className="mb-5 min-w-0 break-words rounded-xl border border-cherry-400/40 bg-cherry-400/10 px-3 py-3 text-[13px] leading-relaxed text-ink"
    >
      <p className="font-semibold text-cherry-200">
        Legal draft awaiting Brenden's confirmation before publication.
      </p>
      <p className="mt-1 text-ink-mut">
        Highlighted [BRENDEN TO CONFIRM] and [ATTORNEY REVIEW REQUIRED] markers still need a
        decision. This page is not approved for publication.
      </p>
    </div>
  );
}

function LegalShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-surface-950 overflow-x-hidden">
      <header className="safe-top sticky top-0 z-50 border-b border-hairline bg-surface-950/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-[430px] items-center justify-between px-4">
          <Link to="/" className="flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
          <Link to="/pricing" className="inline-flex min-h-[44px] items-center text-sm text-ink-mut">
            Pricing
          </Link>
        </div>
        <LegalNav className="mx-auto flex w-full max-w-[430px] flex-wrap items-center justify-center gap-4 px-4 pb-1 text-xs text-ink-mut" />
      </header>
      <main className="mx-auto w-full max-w-[430px] min-w-0 px-4 py-8">
        <DraftBanner />
        <div className="min-w-0 text-sm leading-relaxed text-ink-mut">{children}</div>
      </main>
      <footer className="safe-bottom border-t border-hairline px-4 py-6 text-center text-ink-mut text-xs">
        <LegalNav className="mx-auto flex w-full max-w-[430px] flex-wrap items-center justify-center gap-4" />
      </footer>
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalShell>
      <LegalMarkdown source={termsSource} />
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell>
      <LegalMarkdown source={privacySource} />
    </LegalShell>
  );
}

function RefundRequestForm() {
  const { success, error: toastError } = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [ticketId, setTicketId] = useState<string | null>(null);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (trimmed.length < 10) {
      toastError('Describe the refund in at least 10 characters.');
      return;
    }
    setBusy(true);
    try {
      const res = await billingApi.requestRefund(trimmed);
      setTicketId(res.data.ticket.id);
      setReason('');
      success('Refund request opened. Follow the reply in Support.');
    } catch (err) {
      toastError(extractApiError(err, 'Could not open the refund request. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (ticketId) {
    return (
      <p>
        Your request is open as a support ticket.{' '}
        <Link to={`/support/${ticketId}`} className="underline text-ink">
          Open the ticket
        </Link>
        .
      </p>
    );
  }

  return (
    <form onSubmit={(event) => void onSubmit(event)} className="space-y-3">
      <label className="block text-xs font-medium text-ink" htmlFor="refund-reason">
        What happened
      </label>
      <textarea
        id="refund-reason"
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        rows={4}
        maxLength={4000}
        placeholder="Include the payment time and the Pi transaction id if you have it."
        className="w-full min-w-0 bg-surface-800 border border-surface-600 rounded-xl px-4 py-3 text-ink text-sm placeholder:text-ink-mut/60 focus:outline-none focus:border-cherry-500/50 focus:ring-2 focus:ring-cherry-500 resize-y"
      />
      <Button type="submit" className="w-full justify-center" isLoading={busy} disabled={busy}>
        Request review
      </Button>
    </form>
  );
}

export function RefundsPage() {
  const { isAuthenticated } = useAuth();

  return (
    <LegalShell>
      <LegalMarkdown source={refundSource} />
      <div className="mt-6 space-y-4">
        {!isAuthenticated && (
          <p>
            <Link to="/" className="underline text-ink">
              Sign in with Pi
            </Link>{' '}
            to send a refund request. You can read this policy before you sign in.
          </p>
        )}
        {isAuthenticated && <RefundRequestForm />}
      </div>
    </LegalShell>
  );
}
