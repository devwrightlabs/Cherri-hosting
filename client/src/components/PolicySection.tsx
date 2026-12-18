import type { ReactNode } from 'react';
import Card from './ui/Card';

/** One policy block. Same surface as the pricing FAQ cards. */
export default function PolicySection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <h2 className="text-base font-semibold text-ink font-display mb-2">{title}</h2>
      <div className="text-sm text-ink-mut leading-relaxed space-y-3">{children}</div>
    </Card>
  );
}
