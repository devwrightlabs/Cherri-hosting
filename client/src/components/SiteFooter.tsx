import { Link } from 'react-router-dom';

/** Public links every visitor can open without signing in. */
export const FOOTER_LINKS = [
  { to: '/terms', label: 'Terms' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/refunds', label: 'Refunds' },
  { to: '/support', label: 'Support' },
] as const;

/**
 * Global footer. Same hairline and type scale as the rest of the shell,
 * with the legal and support links a visitor needs before paying.
 */
export default function SiteFooter() {
  return (
    <footer className="safe-bottom border-t border-hairline py-6 px-4 text-center text-ink-mut text-xs">
      <nav
        aria-label="Legal and support"
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 mb-3"
      >
        {FOOTER_LINKS.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className="text-ink-mut hover:text-ink underline-offset-2 hover:underline"
          >
            {link.label}
          </Link>
        ))}
      </nav>
      <p>© {new Date().getFullYear()} Cherri Hosting · Built on IPFS &amp; Pi Network</p>
    </footer>
  );
}
