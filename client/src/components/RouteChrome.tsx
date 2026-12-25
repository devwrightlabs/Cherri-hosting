import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import SkipLink from './SkipLink';
import { titleForPath } from '../lib/routeTitles';
import { canonicalUrlForPath } from '../lib/canonicalUrl';

/** Keeps document.title in sync with the active route. */
export function useDocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = titleForPath(pathname);
  }, [pathname]);
}

/**
 * Keeps <link rel="canonical"> in sync with the active route. Unknown (404)
 * routes drop the canonical link rather than claiming a missing page.
 */
export function useCanonicalLink() {
  const { pathname } = useLocation();
  useEffect(() => {
    const href = canonicalUrlForPath(pathname);
    let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!href) {
      link?.remove();
      return;
    }
    if (!link) {
      link = document.createElement('link');
      link.setAttribute('rel', 'canonical');
      document.head.appendChild(link);
    }
    link.setAttribute('href', href);
  }, [pathname]);
}

/**
 * Root layout for every route: skip link first in DOM order, then the page.
 * Also syncs the per-route document title and canonical URL.
 */
export default function RouteChrome() {
  useDocumentTitle();
  useCanonicalLink();
  return (
    <>
      <SkipLink />
      <Outlet />
    </>
  );
}
