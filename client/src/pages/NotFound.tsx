import { Link, useLocation } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import { ariaCurrentProps } from '../lib/navCurrent';

const primaryCtaClass =
  'inline-flex w-full min-h-[48px] min-w-[44px] items-center justify-center rounded-xl bg-[#0FB5AE] px-5 text-sm font-semibold text-[#0F1117] shadow-gold-sm transition-all hover:brightness-110 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-cherry-500 focus:ring-offset-2 focus:ring-offset-surface-950';

const quietActionClass =
  'inline-flex min-h-[44px] items-center justify-center px-2 text-sm font-medium text-ink-mut underline decoration-ink-mut/40 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink';

export default function NotFound() {
  const { pathname } = useLocation();
  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-surface-950">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col px-4">
        <header className="safe-top flex h-14 items-center">
          <Link to="/" className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
        </header>
        <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-cherry-400">404</p>
          <h1 className="mt-3 font-display text-3xl font-bold text-ink">Page not found</h1>
          <p className="mt-3 max-w-[34ch] text-sm leading-relaxed text-ink-mut">
            That address is not a Cherri Hosting page. Head home or open your dashboard to keep going.
          </p>
          <div className="mt-8 flex w-full flex-col items-center gap-2">
            <Link to="/" className={primaryCtaClass}>
              Back to home
            </Link>
            <Link to="/dashboard" className={quietActionClass}>
              Open dashboard
            </Link>
          </div>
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
