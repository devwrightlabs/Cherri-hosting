import React from 'react';
import TopBar from './TopBar';
import BottomTabBar from './BottomTabBar';
import SiteFooter from './SiteFooter';

interface AppShellProps {
  children: React.ReactNode;
  topRight?: React.ReactNode;
  title?: string;
  bare?: boolean;
}

/**
 * Phone-native shell: sticky top bar, centered content column, bottom tabs.
 * Gutters stay on the 8-point scale and respect iOS safe-area insets.
 */
export default function AppShell({ children, topRight, title, bare = false }: AppShellProps) {
  return (
    <div className="flex flex-col h-[100dvh] overflow-hidden bg-surface-950">
      <TopBar right={topRight} title={title} />

      <main className="flex-1 overflow-y-auto overflow-x-hidden overscroll-y-contain">
        {bare ? (
          children
        ) : (
          <div className="mx-auto w-full max-w-screen-sm px-4 sm:px-6 pt-6 pb-8 space-y-6">
            {children}
            <SiteFooter />
          </div>
        )}
        {bare && <SiteFooter />}
      </main>

      <BottomTabBar />
    </div>
  );
}
