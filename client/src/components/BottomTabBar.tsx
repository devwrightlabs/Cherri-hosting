import { Link, useLocation } from 'react-router-dom';
import { FolderKanban, Home, Rocket, User } from 'lucide-react';
import { ariaCurrentForActive } from '../lib/navCurrent';

interface Tab {
  to: string;
  label: string;
  icon: typeof Home;
  match: (path: string) => boolean;
}

const tabs: Tab[] = [
  { to: '/dashboard', label: 'Home', icon: Home, match: (p) => p === '/dashboard' },
  { to: '/projects', label: 'Projects', icon: FolderKanban, match: (p) => p.startsWith('/projects') },
  { to: '/account', label: 'Account', icon: User, match: (p) => p === '/account' || p === '/billing' },
];

export default function BottomTabBar() {
  const { pathname } = useLocation();
  const deployActive = pathname === '/deploy';
  const left = tabs.slice(0, 2);
  const right = tabs.slice(2);

  return (
    <nav
      className="shrink-0 bg-surface-950/95 backdrop-blur-md border-t border-hairline overflow-visible pt-5"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      <div className="max-w-[430px] mx-auto w-full flex overflow-visible" style={{ height: '56px' }}>
        {left.map((tab) => (
          <TabButton key={tab.to} tab={tab} active={tab.match(pathname)} />
        ))}

        <Link
          to="/deploy"
          aria-label="Deploy to Cloudflare"
          {...ariaCurrentForActive(deployActive)}
          className="flex-1 flex flex-col items-center justify-end pb-2 overflow-visible min-h-[44px]"
        >
          <span
            className={[
              '-mt-5',
              'flex items-center justify-center',
              'w-12 h-12 rounded-2xl',
              'bg-cherry-gradient text-surface-950',
              'transition-transform duration-200 active:scale-95',
              deployActive ? 'shadow-gold ring-2 ring-cherry-400/60' : 'shadow-gold-sm',
            ].join(' ')}
          >
            <Rocket size={22} aria-hidden="true" />
          </span>
          <span className={`mt-1 text-[12px] font-medium ${deployActive ? 'text-cherry-400' : 'text-ink-mut'}`}>
            Deploy
          </span>
        </Link>

        {right.map((tab) => (
          <TabButton key={tab.to} tab={tab} active={tab.match(pathname)} />
        ))}
      </div>
    </nav>
  );
}

function TabButton({ tab, active }: { tab: Tab; active: boolean }) {
  const Icon = tab.icon;
  return (
    <Link
      to={tab.to}
      {...ariaCurrentForActive(active)}
      className="flex-1 flex flex-col items-center justify-end gap-1 pb-2 min-h-[44px]"
      style={{ minWidth: 0 }}
    >
      <Icon size={22} aria-hidden="true" className={active ? 'text-cherry-400' : 'text-ink-mut'} />
      <span className={`text-[12px] font-semibold leading-none ${active ? 'text-cherry-400' : 'text-ink-mut'}`}>
        {tab.label}
      </span>
    </Link>
  );
}
