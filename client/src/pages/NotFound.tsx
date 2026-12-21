import { Link } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import Button from '../components/ui/Button';

export default function NotFound() {
  return (
    <div className="min-h-[100dvh] bg-surface-950 overflow-x-hidden">
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col px-4">
        <header className="safe-top flex h-14 items-center">
          <Link to="/" className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
        </header>
        <main className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-cherry-400">404</p>
          <h1 className="mt-3 font-display text-3xl font-bold text-ink">Page not found</h1>
          <p className="mt-3 max-w-[34ch] text-sm leading-relaxed text-ink-mut">
            That address is not a Cherri Hosting page. Head home or open your dashboard to keep going.
          </p>
          <div className="mt-8 flex w-full flex-col gap-3">
            <Link to="/" className="block w-full">
              <Button className="w-full justify-center">Back to home</Button>
            </Link>
            <Link to="/dashboard" className="block w-full">
              <Button variant="secondary" className="w-full justify-center">
                Open dashboard
              </Button>
            </Link>
          </div>
        </main>
        <footer className="safe-bottom border-t border-hairline py-6 text-center text-xs text-ink-mut">
          <p className="flex flex-wrap items-center justify-center gap-4">
            <Link to="/terms" className="inline-flex min-h-[44px] items-center underline">
              Terms
            </Link>
            <Link to="/privacy" className="inline-flex min-h-[44px] items-center underline">
              Privacy
            </Link>
            <Link to="/refunds" className="inline-flex min-h-[44px] items-center underline">
              Refunds
            </Link>
          </p>
        </footer>
      </div>
    </div>
  );
}
