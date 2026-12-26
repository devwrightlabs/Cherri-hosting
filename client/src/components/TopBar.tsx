import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { LifeBuoy } from 'lucide-react';
import LogoMark from './ui/LogoMark';
import NotificationBell from './NotificationBell';
import { usePiEnv } from '../lib/piEnv';
import { useAuth } from '../providers/AuthProvider';
import { ariaCurrentProps } from '../lib/navCurrent';

interface TopBarProps {
  right?: React.ReactNode;
  title?: string;
}

/**
 * Sticky top bar: brand mark + testnet indicator left, notification bell right.
 * z-50 + relative keeps it above sheet overlays (z-40).
 */
export default function TopBar({ right, title }: TopBarProps) {
  const env = usePiEnv();
  const { isAuthenticated } = useAuth();
  const { pathname } = useLocation();
  return (
    <header className="safe-top shrink-0 relative z-50 bg-surface-950/90 backdrop-blur-md border-b border-hairline">
      <div className="h-14 px-4 flex items-center gap-2 max-w-[430px] mx-auto w-full">
        <Link to="/dashboard" {...ariaCurrentProps(pathname, '/dashboard')} className="flex min-h-[44px] items-center gap-2 min-w-0">
          <LogoMark size={26} />
          <span className="font-display font-bold text-ink text-[15px] tracking-tight truncate">
            {title ?? 'Cherri'}
          </span>
        </Link>
        {env === 'testnet' && (
          <span className="shrink-0 rounded border border-gold/40 bg-gold/10 px-1.5 py-0.5 font-mono text-[12px] font-semibold uppercase tracking-wider text-gold">
            testnet
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {isAuthenticated && (
            <Link
              to="/templates"
              {...ariaCurrentProps(pathname, '/templates')}
              className="min-h-[44px] px-2 inline-flex items-center text-xs font-semibold text-ink-mut hover:text-ink"
            >
              Templates
            </Link>
          )}
          {right}
          {isAuthenticated && (
            <>
              <Link to="/support" {...ariaCurrentProps(pathname, '/support')} aria-label="Support & Feedback Hub" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-ink-mut hover:text-[#0FB5AE] transition-colors">
                <LifeBuoy size={19} aria-hidden="true" />
              </Link>
              <NotificationBell />
            </>
          )}
        </div>
      </div>
    </header>
  );
}
