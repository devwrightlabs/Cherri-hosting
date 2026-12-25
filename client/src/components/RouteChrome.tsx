import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import SkipLink from './SkipLink';
import { titleForPath } from '../lib/routeTitles';
import { canonicalUrlForPath } from '../lib/canonicalUrl';
import { robotsContentForPath } from '../lib/robotsMeta';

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
 * Keeps <meta name="robots"> in sync with the active route: unknown (404)
 * routes get "noindex, nofollow"; valid routes get "index, follow".
 */
export function useRobotsMeta() {
  const { pathname } = useLocation();
  useEffect(() => {
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', robotsContentForPath(pathname));
  }, [pathname]);
}

/**
 * Root layout for every route: skip link first in DOM order, then the page.
 * Also syncs the per-route document title, canonical URL, and robots meta.
 */
export default function RouteChrome() {
  useDocumentTitle();
  useCanonicalLink();
  useRobotsMeta();
  return (
    <>
      <SkipLink />
      <Outlet />
    </>
  );
}
