import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import Button from '../components/ui/Button';
import { useAuth } from '../providers/AuthProvider';
import { useToast } from '../components/ui/Toast';
import { billingApi, extractApiError } from '../lib/api';
import { ariaCurrentProps } from '../lib/navCurrent';

function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <div className="min-h-[100dvh] bg-surface-950 overflow-x-hidden">
      <header className="safe-top sticky top-0 z-50 border-b border-hairline bg-surface-950/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-[430px] items-center justify-between px-4">
          <Link to="/" {...ariaCurrentProps(pathname, '/')} className="flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
          <Link to="/pricing" {...ariaCurrentProps(pathname, '/pricing')} className="inline-flex min-h-[44px] items-center text-sm text-ink-mut">
            Pricing
          </Link>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[430px] min-w-0 px-4 py-8">
        <h1 className="font-display text-3xl font-bold text-ink">{title}</h1>
        <div className="mt-6 space-y-4 text-sm leading-relaxed text-ink-mut">{children}</div>
      </main>
      <footer className="safe-bottom border-t border-hairline px-4 py-6 text-center text-ink-mut text-xs">
        <p className="mx-auto flex w-full max-w-[430px] flex-wrap items-center justify-center gap-4">
          <Link to="/terms" {...ariaCurrentProps(pathname, '/terms')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Terms</Link>
          <Link to="/privacy" {...ariaCurrentProps(pathname, '/privacy')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Privacy</Link>
          <Link to="/refunds" {...ariaCurrentProps(pathname, '/refunds')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">Refunds</Link>
        </p>
      </footer>
    </div>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of use">
      <p>
        Cherri Hosting publishes static sites to Cloudflare Edge. Optional IPFS pinning is available
        when you turn the add-on on. You sign in with Pi Auth only.
      </p>
      <p>
        You are responsible for the sites you deploy. Do not publish phishing pages, malware,
        scams, or content that violates the Acceptable Use Policy.
      </p>
      <p>
        Paid plans are billed in Pi. The checkout screen shows the plan price, any fee, and the
        exact total before you confirm in your Pi Wallet.
      </p>
    </LegalShell>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy">
      <p>
        Cherri Hosting stores your Pi username, project files, deployment history, and billing
        records so the service can host your sites and show invoices.
      </p>
      <p>
        We do not sell account data. Payment confirmation happens in your Pi Wallet. Cherri never
        asks for a wallet seed phrase or private key.
      </p>
      <p>
        Support tickets stay inside the app. There is no separate email inbox for this product.
      </p>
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
    <LegalShell title="Refunds">
      <p>Last updated: 21 December 2026</p>
      <p>
        Pi payments are confirmed in your Pi Wallet. If a payment did not activate your plan,
        open a support ticket from Account and include the payment time.
      </p>
      <p>
        If Cherri Hosting charged a plan that never went live, we will review the payment record
        and restore access or reverse the charge when the payment can be reversed.
      </p>
      <p>
        Free-plan deploys are not billed. Optional IPFS pinning does not add a separate Pi charge
        unless a paid plan is required for that feature.
      </p>
      <p>
        Cherri Hosting cannot push Pi back to a wallet by itself. A refund is a request we review.
        Sign in, then send the form on this page. That opens a support ticket.
      </p>
      {!isAuthenticated && (
        <p>
          <Link to="/" className="inline-flex min-h-[44px] items-center underline text-ink">
            Sign in with Pi
          </Link>{' '}
          to send a refund request. You can read this policy before you sign in.
        </p>
      )}
      {isAuthenticated && <RefundRequestForm />}
    </LegalShell>
  );
}
