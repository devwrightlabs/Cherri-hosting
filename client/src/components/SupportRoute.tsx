import { SupportList } from '../pages/Support';
import PublicSupport from '../pages/PublicSupport';
import { useAuth } from '../providers/AuthProvider';
import Skeleton from './ui/Skeleton';

/**
 * /support is public: signed-out visitors get the public help page (the
 * DevWright Labs website footer links here), signed-in users get tickets.
 */
export default function SupportRoute() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <main id="main" tabIndex={-1} className="block min-h-[100dvh] bg-surface-950 px-4 py-8">
        <div className="mx-auto w-full max-w-[430px] space-y-4">
          <Skeleton className="h-8 w-40" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      </main>
    );
  }

  return isAuthenticated ? <SupportList /> : <PublicSupport />;
}
