import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';

function LegalShell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-surface-950 overflow-x-hidden">
      <header className="safe-top sticky top-0 z-50 border-b border-hairline bg-surface-950/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-screen-sm items-center justify-between px-4 sm:px-6">
          <Link to="/" className="flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
          <Link to="/pricing" className="inline-flex min-h-[44px] items-center text-sm text-ink-mut">
            Pricing
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-screen-sm px-4 py-8 sm:px-6">
        <h1 className="font-display text-3xl font-bold text-ink">{title}</h1>
        <div className="mt-6 space-y-4 text-sm leading-relaxed text-ink-mut">{children}</div>
      </main>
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

export function RefundsPage() {
  return (
    <LegalShell title="Refunds">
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
    </LegalShell>
  );
}
