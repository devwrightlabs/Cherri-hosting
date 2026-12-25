import { Link, isRouteErrorResponse, useRouteError } from 'react-router-dom';
import LogoMark from '../components/ui/LogoMark';
import NotFound from './NotFound';
import SkipLink from '../components/SkipLink';
import { NOT_FOUND_TITLE } from '../lib/routeTitles';
import { ROBOTS_NOINDEX } from '../lib/robotsMeta';
import { useEffect } from 'react';

const primaryCtaClass =
  'inline-flex w-full min-h-[48px] min-w-[44px] items-center justify-center rounded-xl bg-[#0FB5AE] px-5 text-sm font-semibold text-[#0F1117] shadow-gold-sm transition-all hover:brightness-110 active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-cherry-500 focus:ring-offset-2 focus:ring-offset-surface-950';

const quietActionClass =
  'inline-flex min-h-[44px] items-center justify-center px-2 text-sm font-medium text-ink-mut underline decoration-ink-mut/40 underline-offset-4 transition-colors hover:text-ink hover:decoration-ink';

export function RouteErrorScreen() {
  return (
    <div className="min-h-[100dvh] overflow-x-hidden bg-surface-950">
      <SkipLink />
      <div className="mx-auto flex min-h-[100dvh] w-full max-w-[430px] flex-col px-4">
        <header className="safe-top flex h-14 items-center">
          <Link to="/" className="inline-flex min-h-[44px] items-center gap-2">
            <LogoMark size={26} />
            <span className="font-display text-[15px] font-bold text-ink">Cherri Hosting</span>
          </Link>
        </header>
        <main id="main" tabIndex={-1} className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <p className="text-[12px] font-semibold uppercase tracking-wider text-cherry-400">
            Something went wrong
          </p>
          <h1 className="mt-3 font-display text-3xl font-bold text-ink">This screen could not load</h1>
          <p className="mt-3 max-w-[34ch] text-sm leading-relaxed text-ink-mut">
            Cherri Hosting hit a problem rendering this page. Your projects and billing history are
            still saved.
          </p>
          <div className="mt-8 flex w-full flex-col items-center gap-2">
            <Link to="/" className={primaryCtaClass}>
              Back to home
            </Link>
            <Link to="/dashboard" className={quietActionClass}>
              Open dashboard
            </Link>
          </div>
        </main>
      </div>
    </div>
  );
}

export function routeErrorElement(error: unknown) {
  if (isRouteErrorResponse(error) && error.status === 404) {
    return (
      <>
        <SkipLink />
        <NotFound />
      </>
    );
  }
  return <RouteErrorScreen />;
}

export default function RouteError() {
  const error = useRouteError();
  const is404 = isRouteErrorResponse(error) && error.status === 404;
  useEffect(() => {
    document.title = is404 ? NOT_FOUND_TITLE : 'Something Went Wrong — Cherri Hosting';
    // Route errors render outside RouteChrome: never index an error screen and
    // never advertise a canonical URL for it.
    document.head.querySelector('link[rel="canonical"]')?.remove();
    let meta = document.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.setAttribute('name', 'robots');
      document.head.appendChild(meta);
    }
    meta.setAttribute('content', ROBOTS_NOINDEX);
  }, [is404]);
  return routeErrorElement(error);
}
