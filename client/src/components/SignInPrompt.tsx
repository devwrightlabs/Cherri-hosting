import { Link, useLocation } from 'react-router-dom';
import LogoMark from './ui/LogoMark';
import Button from './ui/Button';
import DeployPreflightLab from './deploy/DeployPreflightLab';
import PiNetReadinessInspector from './deploy/PiNetReadinessInspector';
import PiBrowserFrameSimulator from './deploy/PiBrowserFrameSimulator';
import MissingAssetMap from './deploy/MissingAssetMap';
import { usePiAuth } from '../hooks/usePiAuth';
import PiBrowserSignInNotice from './pi/PiBrowserSignInNotice';
import { rememberAuthRedirect } from '../lib/authRedirect';
import { ariaCurrentProps } from '../lib/navCurrent';

interface PromptCopy {
  eyebrow: string;
  title: string;
  body: string;
  unlocks: string[];
}

const COPY: Record<string, PromptCopy> = {
  '/templates': {
    eyebrow: 'Templates',
    title: 'Sign in to browse templates',
    body: 'Pick a ready-made Pi-ready starter and publish it to Cloudflare Edge in a few taps.',
    unlocks: [
      'Curated static and Pi app templates',
      'One-tap project creation from any template',
      'Instant preview link after deploy',
    ],
  },
  '/deploy': {
    eyebrow: 'Deploy',
    title: 'Sign in to deploy your site',
    body: 'Upload a folder or ZIP and get a live Cloudflare Edge preview in seconds.',
    unlocks: [
      'Drag-and-drop folder or ZIP upload with pre-upload file review',
      'Plain-English deploy failure explainer, version history & 1-tap rollback',
      'Pay with Pi only when you upgrade',
    ],
  },
};

const FALLBACK: PromptCopy = {
  eyebrow: 'Members only',
  title: 'Sign in to continue',
  body: 'This page is part of your Cherri Hosting workspace.',
  unlocks: ['Your projects and deployments', 'Version history and rollback'],
};

/**
 * Polished sign-in prompt shown in place on gated routes (/templates, /deploy)
 * when the visitor is signed out. The URL stays on the intended path and the
 * path is remembered so the Pi sign-in flow returns the user here.
 */
export default function SignInPrompt() {
  const location = useLocation();
  const { signIn, isLoading, error, notice, needsPiBrowser } = usePiAuth();
  const path = location.pathname.replace(/\/+$/, '') || '/';
  const copy = COPY[path] ?? FALLBACK;
  const returnTo = `${location.pathname}${location.search}`;

  const handleSignIn = () => {
    rememberAuthRedirect(returnTo);
    void signIn();
  };

  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-dark-gradient">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col px-4">
        <header className="safe-top flex h-14 items-center justify-between">
          <Link to="/" {...ariaCurrentProps(location.pathname, '/')} className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
          <Link
            to="/pricing"
            {...ariaCurrentProps(location.pathname, '/pricing')}
            className="inline-flex min-h-[44px] items-center px-1 text-sm text-ink-mut transition-colors hover:text-ink"
          >
            Pricing
          </Link>
        </header>

        <main id="main" tabIndex={-1} className="flex flex-1 flex-col justify-center py-8">
          <section
            aria-labelledby="signin-prompt-title"
            className="animate-fade-up relative overflow-hidden rounded-3xl border border-hairline bg-surface-900 p-6 shadow-card"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-[#0FB5AE]/20 blur-3xl"
            />
            <div className="relative">
              <div className="flex items-center gap-3">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#0FB5AE]/30 bg-[#0FB5AE]/10 text-[#0FB5AE]">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <rect x="3" y="11" width="18" height="11" rx="2" />
                    <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                  </svg>
                </span>
                <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">{copy.eyebrow}</p>
              </div>

              <h1 id="signin-prompt-title" className="mt-5 font-display text-2xl font-bold leading-tight text-ink">
                {copy.title}
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-ink-mut">{copy.body}</p>

              <ul className="mt-5 space-y-2">
                {copy.unlocks.map((item) => (
                  <li key={item} className="flex items-start gap-2 text-sm text-ink">
                    <svg className="mt-0.5 shrink-0 text-[#0FB5AE]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M5 12.5 10 17l9-10" />
                    </svg>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>

              <div className="mt-6 flex flex-col items-center gap-2">
                <Button size="lg" className="w-full justify-center" onClick={handleSignIn} isLoading={isLoading}>
                  Sign in with Pi
                </Button>
                <Link
                  to="/"
                  className="inline-flex min-h-[44px] items-center justify-center px-2 text-sm font-medium text-ink-mut underline decoration-ink-mut/40 underline-offset-4 hover:text-ink"
                >
                  Back to home
                </Link>
              </div>
              {(notice || error) && (
                <PiBrowserSignInNotice notice={notice} needsPiBrowser={needsPiBrowser} error={error} />
              )}
              <p className="mt-4 text-center text-xs text-ink-mut">
                After you sign in, we bring you right back to this page.
              </p>
            </div>
          </section>

          {path === '/deploy' && (
            <>
              <DeployPreflightLab />
              <div className="mt-6 space-y-6">
                <PiNetReadinessInspector />
                <PiBrowserFrameSimulator />
                <MissingAssetMap />
              </div>
            </>
          )}
        </main>

        <footer className="safe-bottom py-6 text-center text-xs text-ink-mut">
          Cherri Hosting · Cloudflare Edge hosting for Pi apps
        </footer>
      </div>
    </div>
  );
}
