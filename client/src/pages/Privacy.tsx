import { Link } from 'react-router-dom';
import PublicLayout from '../components/PublicLayout';
import PageHeader from '../components/ui/PageHeader';
import PolicySection from '../components/PolicySection';

export default function Privacy() {
  return (
    <PublicLayout>
      <PageHeader
        title="Privacy Policy"
        subtitle="Effective December 18, 2026. How Cherri Hosting handles information."
      />

      <PolicySection title="What we store">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Your Pi Network user id and username, which identify the account.</li>
          <li>Plan, storage use, projects, and deployment metadata.</li>
          <li>Files you choose to publish. Sites are served from Cloudflare Edge, and an IPFS copy is kept only if you turn that add-on on.</li>
          <li>
            Payment references: Pi payment ids, transaction ids, quoted amounts, and the plan.
            We do not receive your Pi wallet secret or seed.
          </li>
          <li>Support tickets and refund requests you submit in the app.</li>
        </ul>
      </PolicySection>

      <PolicySection title="What we do not collect">
        <p>
          There is no email address on the account, no password we store, and no credit-card
          number. Pi payments run through the Pi Network payment flow. We do not sell personal
          information.
        </p>
      </PolicySection>

      <PolicySection title="Why we use it">
        <p>
          To sign you in, host deployments, charge the plan you select, enforce storage limits,
          answer support and refund requests, and block abuse.
        </p>
      </PolicySection>

      <PolicySection title="How long it stays">
        <p>
          Account and billing records stay while the account exists and as needed to resolve a
          payment or a ticket. A published site, and any optional IPFS copy, can remain available after you cancel.
        </p>
      </PolicySection>

      <PolicySection title="Asking about your data">
        <p>
          Sign in and open a ticket from{' '}
          <Link to="/support" className="text-gold hover:underline">Support</Link>. Include your
          Pi username and what you want reviewed.
        </p>
      </PolicySection>
    </PublicLayout>
  );
}
