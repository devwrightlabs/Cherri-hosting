import { Link } from 'react-router-dom';
import PublicLayout from '../components/PublicLayout';
import PageHeader from '../components/ui/PageHeader';
import PolicySection from '../components/PolicySection';
import {
  BILLING_BUFFER_BPS,
  PI_BILLING_NOTE,
  PLAN_CATALOG,
  PUBLIC_PLAN_ORDER,
  formatMonthlyUsd,
} from '@cherri/pricing';

const bufferPercent = BILLING_BUFFER_BPS / 100;

export default function Terms() {
  return (
    <PublicLayout>
      <PageHeader
        title="Terms of Service"
        subtitle="Effective December 18, 2026. These terms cover use of Cherri Hosting."
      />

      <PolicySection title="The service">
        <p>
          Cherri Hosting publishes static websites and web apps to Cloudflare Edge. Optional IPFS
          pinning is available when you turn that add-on on. You sign in with Pi Auth only. There
          is no email account and no credit-card checkout.
        </p>
      </PolicySection>

      <PolicySection title="Your account">
        <p>
          You are responsible for what that Pi identity deploys. Do not publish phishing, malware,
          wallet drainers, scams, or anything illegal. Deployments also require the Acceptable Use
          Policy shown in the deploy flow. We can take a deployment down and end access when that
          policy is broken.
        </p>
      </PolicySection>

      <PolicySection title="Plans and payment">
        <p>{PI_BILLING_NOTE}</p>
        <p>
          Each quote adds a conversion buffer of {bufferPercent}% so exchange slippage is not
          billed short. You confirm the Pi amount in the Pi payment prompt before paying. Paying
          less does not start a plan. Paying more does not move you to a higher plan.
        </p>
        <ul className="space-y-1.5">
          {PUBLIC_PLAN_ORDER.map((key) => {
            const plan = PLAN_CATALOG[key];
            return (
              <li key={plan.key} className="flex items-baseline justify-between gap-3 text-ink">
                <span>{plan.label}</span>
                <span className="font-mono text-xs text-ink-mut">
                  {formatMonthlyUsd(plan.usd)}
                  {plan.usd > 0 ? '/month' : ''} · {plan.storageLabel}
                </span>
              </li>
            );
          })}
        </ul>
        <p>
          Annual billing, when you choose it at checkout, charges 10 times the monthly Pi quote
          and covers 12 months. Current prices are on{' '}
          <Link to="/pricing" className="text-gold hover:underline">Pricing</Link>.
        </p>
      </PolicySection>

      <PolicySection title="Cancellation">
        <p>
          You can cancel a paid plan from Account or Billing after you sign in. Cancellation ends
          the paid plan immediately and returns the account to Starter. It does not by itself
          return Pi. See the{' '}
          <Link to="/refunds" className="text-gold hover:underline">Refund Policy</Link>.
        </p>
      </PolicySection>

      <PolicySection title="Hosting">
        <p>
          Published sites are served from Cloudflare Edge. If you turn on the IPFS add-on, that
          copy is content-addressed. Cancelling a plan does not promise that every prior publish
          or pin is deleted.
        </p>
      </PolicySection>

      <PolicySection title="Contact">
        <p>
          Support is in the app. Visit{' '}
          <Link to="/support" className="text-gold hover:underline">Support</Link> before or after
          you sign in. There is no email support.
        </p>
      </PolicySection>
    </PublicLayout>
  );
}
