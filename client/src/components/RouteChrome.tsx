import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import SkipLink from './SkipLink';
import { titleForPath } from '../lib/routeTitles';

/** Keeps document.title in sync with the active route. */
export function useDocumentTitle() {
  const { pathname } = useLocation();
  useEffect(() => {
    document.title = titleForPath(pathname);
  }, [pathname]);
}

/**
 * Root layout for every route: skip link first in DOM order, then the page.
 * Also syncs the per-route document title.
 */
export default function RouteChrome() {
  useDocumentTitle();
  return (
    <>
      <SkipLink />
      <Outlet />
    </>
  );
}
