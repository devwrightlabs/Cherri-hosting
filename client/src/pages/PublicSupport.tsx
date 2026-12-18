import { Link } from 'react-router-dom';
import PublicLayout from '../components/PublicLayout';
import PageHeader from '../components/ui/PageHeader';
import PolicySection from '../components/PolicySection';
import Button from '../components/ui/Button';

/** Support anyone can read before creating a Pi session. */
export default function PublicSupport() {
  return (
    <PublicLayout>
      <PageHeader
        title="Support"
        subtitle="You can read this before you sign in. Cherri Hosting does not offer email support."
      />

      <PolicySection title="How to reach us">
        <p>
          Sign in with Pi from the home page, then open Support again to create a ticket. We
          read and reply on that ticket inside the app. Include your Pi username and, for a
          payment problem, the Pi transaction id.
        </p>
        <Link to="/" className="inline-block">
          <Button>Sign in with Pi</Button>
        </Link>
      </PolicySection>

      <PolicySection title="Refunds and cancellation">
        <p>
          Paid plans are cancelled from Account or Billing after you sign in. To ask for a
          refund review, use the form on the refund policy, Account, or Billing.
        </p>
        <p>
          <Link to="/refunds" className="text-gold hover:underline">Refund policy</Link>
        </p>
      </PolicySection>

      <PolicySection title="Policies">
        <p className="flex flex-wrap gap-x-4 gap-y-2">
          <Link to="/terms" className="text-gold hover:underline">Terms of Service</Link>
          <Link to="/privacy" className="text-gold hover:underline">Privacy Policy</Link>
          <Link to="/pricing" className="text-gold hover:underline">Pricing</Link>
        </p>
      </PolicySection>
    </PublicLayout>
  );
}
