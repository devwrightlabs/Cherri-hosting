import { Link } from 'react-router-dom';
import PublicLayout from '../components/PublicLayout';
import PageHeader from '../components/ui/PageHeader';
import PolicySection from '../components/PolicySection';
import PlanBillingActions from '../components/billing/PlanBillingActions';
import { useAuth } from '../providers/AuthProvider';
import {
  BILLING_BUFFER_BPS,
  PI_BILLING_NOTE,
  PLAN_CATALOG,
  PUBLIC_PLAN_ORDER,
  formatMonthlyUsd,
} from '@cherri/pricing';

const bufferPercent = BILLING_BUFFER_BPS / 100;

export default function Refunds() {
  const { isAuthenticated } = useAuth();

  return (
    <PublicLayout>
      <PageHeader
        title="Refund Policy"
        subtitle="How Pi payments, cancellation, and refund requests work."
      />

      <PolicySection title="What you are charged">
        <p>{PI_BILLING_NOTE}</p>
        <p>
          The server builds a short-lived quote from the US-dollar price and the live Pi rate,
          plus a {bufferPercent}% conversion buffer. Checkout charges that quoted Pi amount. We
          do not charge a card, and we do not keep a second, fixed Pi sticker price.
        </p>
        <ul className="space-y-1.5">
          {PUBLIC_PLAN_ORDER.map((key) => {
            const plan = PLAN_CATALOG[key];
            const price = formatMonthlyUsd(plan.usd);
            return (
              <li key={plan.key}>
                {plan.label}: {price}
                {plan.usd > 0 ? ' per month' : ''} ({plan.storageLabel} storage)
              </li>
            );
          })}
        </ul>
        <p>
          Annual billing charges 10 times the monthly Pi quote and the plan period is 12 months.
          See <Link to="/pricing" className="text-gold hover:underline">Pricing</Link>.
        </p>
      </PolicySection>

      <PolicySection title="When a payment does not start a plan">
        <p>
          A payment below the quoted Pi amount is rejected and does not start a paid plan. A
          payment above the quote does not upgrade you to a higher plan. If Pi shows a completed
          payment but the plan never activated, request a refund review and include the Pi
          transaction id.
        </p>
      </PolicySection>

      <PolicySection title="How to cancel">
        <p>
          Sign in with Pi, then open Account or Billing and choose Cancel plan. Cancellation
          takes effect immediately: the account returns to Starter and the free storage limit.
          Existing published files are not automatically deleted. Cancellation does not transfer
          Pi back to your wallet.
        </p>
      </PolicySection>

      <PolicySection title="How to request a refund">
        <p>
          Cherri Hosting cannot push Pi back to a wallet by itself. A refund is a request we
          review. Sign in, then submit the form on this page, or the same form on Account or
          Billing. That opens a support ticket. Follow the reply under{' '}
          <Link to="/support" className="text-gold hover:underline">Support</Link>.
        </p>
        <p>
          Use this for a duplicate charge, a completed payment that never activated a plan, or a
          charge that does not match the quote you confirmed. A change of mind is handled by
          cancelling. Prepaid Pi for a period that already started is not returned automatically.
        </p>
        {!isAuthenticated && (
          <p>
            <Link to="/" className="text-gold hover:underline">Sign in with Pi</Link> to submit a
            request. You can read this policy before you sign in.
          </p>
        )}
      </PolicySection>

      {isAuthenticated && <PlanBillingActions />}
    </PublicLayout>
  );
}
