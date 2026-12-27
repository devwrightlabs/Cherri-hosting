import { Link, useLocation } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import { ariaCurrentProps } from '../lib/navCurrent';
import PiShareBanner from '../components/PiShareBanner';
import { SupportHubContent } from './SupportHub';

export default function PublicSupport() {
  const { pathname } = useLocation();

  return (
    <div className="min-h-[100dvh] bg-[#0F1117] text-ink overflow-x-hidden">
      <header className="safe-top sticky top-0 z-50 bg-[#0F1117]/90 backdrop-blur-md border-b border-hairline">
        <div className="mx-auto flex h-14 w-full max-w-[430px] items-center justify-between px-4">
          <Link to="/" {...ariaCurrentProps(pathname, '/')} className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display font-bold text-ink text-[15px] tracking-tight">
              Cherri Hosting
            </span>
          </Link>
          <div className="flex items-center gap-3">
            <Link to="/pricing" {...ariaCurrentProps(pathname, '/pricing')} className="inline-flex min-h-[44px] items-center text-ink-mut hover:text-ink text-sm transition-colors">
              Pricing
            </Link>
            <Link to="/support" {...ariaCurrentProps(pathname, '/support')} className="inline-flex min-h-[44px] items-center text-[#0FB5AE] text-sm font-semibold">
              Support
            </Link>
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[430px] px-4 pt-6 pb-10">
        <SupportHubContent />
        <div className="mt-6">
          <PiShareBanner />
        </div>
      </main>

      <footer className="safe-bottom border-t border-hairline px-4 py-6 text-center text-ink-mut text-xs">
        <p>Need account-specific help? Sign in with Pi on the Private Tickets tab.</p>
        <p className="mt-1">© {new Date().getFullYear()} Cherri Hosting · Cloudflare Edge · Pi Network</p>
        <p className="mt-3 flex flex-wrap items-center justify-center gap-4">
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
  );
}
