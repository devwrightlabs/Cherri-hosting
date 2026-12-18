import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import LogoMark from './ui/LogoMark';
import SiteFooter from './SiteFooter';

/** Public chrome shared by legal, support, and other pre-login pages. */
export default function PublicLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-[100dvh] bg-surface-950 flex flex-col">
      <header className="safe-top sticky top-0 z-50 bg-surface-950/85 backdrop-blur-md border-b border-hairline">
        <div className="h-14 px-4 flex items-center justify-between max-w-screen-sm mx-auto w-full">
          <Link to="/" className="flex items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display font-bold text-ink text-[15px] tracking-tight">
              Cherri Hosting
            </span>
          </Link>
          <Link to="/pricing" className="text-ink-mut hover:text-ink text-sm transition-colors">
            Pricing
          </Link>
        </div>
      </header>
      <main className="flex-1 w-full max-w-screen-sm mx-auto px-5 pt-7 pb-10 space-y-5">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}
