import { useCallback, useEffect, useState } from 'react';
import AppShell from '../components/AppShell';
import PageHeader from '../components/ui/PageHeader';
import AnalyticsView from '../components/analytics/AnalyticsView';
import { analyticsApi, extractApiError } from '../lib/api';
import type { AnalyticsRange, AnalyticsSnapshot } from '../types';

export default function Analytics() {
  const [range, setRange] = useState<AnalyticsRange>('24h');
  const [analytics, setAnalytics] = useState<AnalyticsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    analyticsApi
      .overview(range)
      .then((res) => setAnalytics((res.data as { analytics: AnalyticsSnapshot }).analytics))
      .catch((err) => setError(extractApiError(err, 'Could not load analytics.')))
      .finally(() => setLoading(false));
  }, [range]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <AppShell>
      <PageHeader title="Analytics" subtitle="Traffic, uptime, and bandwidth from recorded events." />
      <AnalyticsView
        analytics={analytics}
        range={range}
        onRangeChange={setRange}
        isLoading={loading}
        error={error}
        onRetry={load}
      />
    </AppShell>
  );
}
