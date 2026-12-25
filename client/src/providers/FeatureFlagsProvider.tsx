import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  isFlagOn,
  normalizePublicFeatures,
  type FeatureFlagMap,
} from '../lib/featureFlags';

interface FeatureFlagsContextValue {
  flags: FeatureFlagMap;
  degraded: boolean;
  loading: boolean;
  isEnabled: (key: string) => boolean;
  refresh: () => Promise<void>;
}

const FeatureFlagsContext = createContext<FeatureFlagsContextValue>({
  flags: {},
  degraded: true,
  loading: true,
  isEnabled: () => false,
  refresh: async () => undefined,
});

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<FeatureFlagMap>({});
  const [degraded, setDegraded] = useState(true);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/features', {
        method: 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        setFlags({});
        setDegraded(true);
        return;
      }
      const json: unknown = await res.json();
      const parsed = normalizePublicFeatures(json);
      setFlags(parsed.flags);
      setDegraded(parsed.degraded);
    } catch {
      setFlags({});
      setDegraded(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const value = useMemo<FeatureFlagsContextValue>(
    () => ({
      flags,
      degraded,
      loading,
      isEnabled: (key: string) => {
        if (loading) return false;
        return isFlagOn(flags, key, degraded);
      },
      refresh,
    }),
    [flags, degraded, loading, refresh],
  );

  return <FeatureFlagsContext.Provider value={value}>{children}</FeatureFlagsContext.Provider>;
}

export function useFeatures(): FeatureFlagsContextValue {
  return useContext(FeatureFlagsContext);
}

export function FeatureGate({
  flag,
  fallback = null,
  children,
}: {
  flag: string;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { isEnabled } = useFeatures();
  if (!isEnabled(flag)) return <>{fallback}</>;
  return <>{children}</>;
}
