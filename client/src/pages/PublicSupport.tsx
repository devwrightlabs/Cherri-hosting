import { Link, useLocation } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import Button from '../components/ui/Button';
import { usePiAuth } from '../hooks/usePiAuth';
import { rememberAuthRedirect } from '../lib/authRedirect';
import { ariaCurrentProps } from '../lib/navCurrent';

const faqs = [
  {
    q: 'How do I deploy a site?',
    a: 'Sign in with Pi, open Deploy, and drop a folder or ZIP. Cherri publishes it to Cloudflare Edge and gives you a live preview link.',
  },
  {
    q: 'How do payments work?',
    a: 'Paid plans and add-ons are paid with Pi from your Pi Wallet. Every checkout shows the itemized price before you approve anything.',
  },
  {
    q: 'Can I roll back a bad deploy?',
    a: 'Yes. Every successful deploy is kept in version history, so you can restore an earlier version from your project page.',
  },
  {
    q: 'Do I need a validation key for my Pi app?',
    a: 'If you register your site in the Pi Developer Portal, add the validation-key.txt file Pi gives you to your upload so Pi can verify ownership.',
  },
];

/**
 * Public support page for signed-out visitors (linked from the DevWright
 * Labs website footer). Signed-in users see their ticket list instead.
 */
export default function PublicSupport() {
  const { signIn, isLoading, error } = usePiAuth();
  const { pathname } = useLocation();

  const handleSignIn = () => {
    rememberAuthRedirect('/support');
    void signIn();
  };

  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-dark-gradient">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col px-4">
        <header className="safe-top flex h-14 items-center justify-between">
          <Link to="/" {...ariaCurrentProps(pathname, '/')} className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
          <Link
            to="/pricing"
            {...ariaCurrentProps(pathname, '/pricing')}
            className="inline-flex min-h-[44px] items-center px-1 text-sm text-ink-mut transition-colors hover:text-ink"
          >
            Pricing
          </Link>
        </header>

        <main id="main" tabIndex={-1} className="flex-1 pb-8">
          <section className="animate-fade-in pt-6 text-center">
            <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border border-[#0FB5AE]/30 bg-[#0FB5AE]/10 text-[#0FB5AE]">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z" />
                <path d="M9.5 9.5a2.5 2.5 0 1 1 3.4 2.3c-.6.3-.9.7-.9 1.4" />
                <path d="M12 16.5h.01" />
              </svg>
            </span>
            <p className="mt-4 text-[12px] font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">Support</p>
            <h1 className="mt-2 font-display text-3xl font-bold text-ink">How can we help?</h1>
            <p className="mx-auto mt-3 max-w-[34ch] text-sm leading-relaxed text-ink-mut">
              Answers to common questions below. Signed-in Pioneers can open a ticket and chat with us right in the app.
            </p>
          </section>

          <section aria-labelledby="support-faq" className="mt-8 space-y-3">
            <h2 id="support-faq" className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-mut">
              Common questions
            </h2>
            {faqs.map((f) => (
              <article key={f.q} className="rounded-2xl border border-hairline bg-surface-900 p-4">
                <h3 className="text-sm font-semibold text-ink">{f.q}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-ink-mut">{f.a}</p>
              </article>
            ))}
          </section>

          <section className="relative mt-6 overflow-hidden rounded-3xl border border-[#0FB5AE]/30 bg-surface-900 p-5">
            <div aria-hidden="true" className="pointer-events-none absolute -left-12 -top-12 h-36 w-36 rounded-full bg-[#0FB5AE]/20 blur-3xl" />
            <div className="relative">
              <h2 className="font-display text-lg font-bold text-ink">Need to reach us?</h2>
              <p className="mt-2 text-sm leading-relaxed text-ink-mut">
                Sign in with Pi to open a support ticket. We read and reply to every ticket inside Cherri Hosting.
              </p>
              <Button size="lg" className="mt-4 w-full justify-center" onClick={handleSignIn} isLoading={isLoading}>
                Sign in with Pi
              </Button>
              {error && (
                <p className="mt-3 text-center text-sm text-red-400" role="alert">
                  {error}
                </p>
              )}
            </div>
          </section>
        </main>

        <footer className="safe-bottom border-t border-hairline py-6 text-center text-xs text-ink-mut">
          <p className="flex flex-wrap items-center justify-center gap-4">
            <Link to="/terms" {...ariaCurrentProps(pathname, '/terms')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">
              Terms
            </Link>
            <Link to="/privacy" {...ariaCurrentProps(pathname, '/privacy')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">
              Privacy
            </Link>
            <Link to="/refunds" {...ariaCurrentProps(pathname, '/refunds')} className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-1 underline">
              Refunds
            </Link>
          </p>
        </footer>
      </div>
    </div>
  );
}
