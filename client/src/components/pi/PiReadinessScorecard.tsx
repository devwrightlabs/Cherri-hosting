import { useCallback, useEffect, useState } from 'react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Input from '../ui/Input';
import StatTile from '../ui/StatTile';
import Skeleton from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import {
  extractApiError,
  projectsApi,
  type PiReadinessResponse,
} from '../../lib/api';
import { PI_DEVELOPER_PORTAL_URL } from '../../lib/constants';
import { formatOrganicCount, scoreRingOffset, scoreTone } from '../../lib/piReadinessView';
import { openExternal } from '../../lib/openExternal';

interface PiReadinessScorecardProps {
  projectId: string;
  compact?: boolean;
  canManage?: boolean;
}

const RING = 2 * Math.PI * 36;

export default function PiReadinessScorecard({
  projectId,
  compact = false,
  canManage = true,
}: PiReadinessScorecardProps) {
  const { success, error: toastError } = useToast();
  const [data, setData] = useState<PiReadinessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [privacyUrl, setPrivacyUrl] = useState('');
  const [termsUrl, setTermsUrl] = useState('');
  const [validationKey, setValidationKey] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    projectsApi
      .piReadiness(projectId)
      .then((res) => setData(res.data))
      .catch((err) => setError(extractApiError(err, 'Could not load the .pi readiness scorecard.')))
      .finally(() => setLoading(false));
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveConfig(patch: Parameters<typeof projectsApi.updatePiConfig>[1]): Promise<void> {
    setSaving(true);
    try {
      await projectsApi.updatePiConfig(projectId, patch);
      success('Pi readiness details saved');
      load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not save those details.'));
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-5 w-48 mb-3" />
        <Skeleton className="h-24 w-full" />
      </Card>
    );
  }

  if (error || !data) {
    return (
      <Card>
        <p className="text-sm text-ink font-medium">.pi readiness</p>
        <p className="text-xs text-ink-mut mt-1">{error || 'Scorecard unavailable.'}</p>
        <div className="mt-3">
          <Button size="sm" variant="secondary" onClick={load}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  const { scorecard } = data;
  const tone = scoreTone(scorecard.score);
  const ringColor = tone === 'live' ? '#10B981' : tone === 'amber' ? '#F59E0B' : '#F87171';

  return (
    <Card>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-semibold text-ink font-display">.pi readiness scorecard</h2>
          <p className="text-xs text-ink-mut mt-1 leading-relaxed">
            Honest technical checks and recorded organic usage for Pi&apos;s 1-year rule.
            Counters stay at 0 until real traffic is recorded.
          </p>
        </div>
        <button
          type="button"
          className="text-xs text-cherry-400 underline min-h-[44px]"
          onClick={() => openExternal(PI_DEVELOPER_PORTAL_URL)}
        >
          develop.pi
        </button>
      </div>

      <div className="flex items-center gap-4 mb-5">
        <svg width="88" height="88" viewBox="0 0 88 88" aria-hidden="true">
          <circle cx="44" cy="44" r="36" fill="none" stroke="#2A2F3A" strokeWidth="8" />
          <circle
            cx="44"
            cy="44"
            r="36"
            fill="none"
            stroke={ringColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={RING}
            strokeDashoffset={scoreRingOffset(scorecard.score, RING)}
            transform="rotate(-90 44 44)"
          />
          <text x="44" y="49" textAnchor="middle" fill="#F4F5F7" fontSize="18" fontWeight="700">
            {scorecard.score}
          </text>
        </svg>
        <div>
          <p className="text-sm font-semibold text-ink">Compliance score</p>
          <p className="text-xs text-ink-mut mt-1">
            {data.customDomain ? data.customDomain : 'No .pi domain saved yet'}
          </p>
          {data.liveUrl && (
            <p className="text-[12px] font-mono text-ink-mut mt-1 break-all">{data.liveUrl}</p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2 mb-5">
        {scorecard.technical.map((check) => (
          <Badge key={check.id} variant={check.passed ? 'success' : 'warning'} dot>
            {check.label}
          </Badge>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 mb-5">
        <StatTile
          label="Pi Browser visits · 30d"
          value={formatOrganicCount(scorecard.organic.visits30d)}
          mono
        />
        <StatTile
          label="Verified sign-ins · 30d"
          value={formatOrganicCount(scorecard.organic.authSignIns30d)}
          mono
        />
        <StatTile
          label="Completed payments · 30d"
          value={formatOrganicCount(scorecard.organic.completedTransactions30d)}
          mono
        />
        <StatTile
          label="Active days · 365d"
          value={formatOrganicCount(scorecard.organic.activeDays365d)}
          mono
        />
      </div>

      {scorecard.organic.empty && (
        <p className="text-xs text-ink-mut leading-relaxed mb-5 rounded-xl border border-hairline bg-surface-800 px-3 py-2">
          {scorecard.organic.emptyState}
        </p>
      )}

      {!compact && (
        <>
          <h3 className="text-sm font-semibold text-ink mb-2">develop.pi checklist</h3>
          <ul className="space-y-2 mb-5">
            {scorecard.checklist.map((item) => (
              <li key={item.id} className="rounded-xl border border-hairline bg-surface-800 px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-ink">{item.label}</span>
                  <Badge variant={item.passed ? 'success' : 'default'}>
                    {item.passed ? 'Done' : 'Open'}
                  </Badge>
                </div>
                <p className="text-[12px] text-ink-mut mt-1 leading-relaxed">{item.detail}</p>
              </li>
            ))}
          </ul>

          {canManage && (
          <div className="space-y-3">
            <Input
              label="Privacy policy URL"
              value={privacyUrl}
              onChange={(e) => setPrivacyUrl(e.target.value)}
              placeholder="https://"
            />
            <Input
              label="Terms of service URL"
              value={termsUrl}
              onChange={(e) => setTermsUrl(e.target.value)}
              placeholder="https://"
            />
            <Input
              label="Pi validation key"
              value={validationKey}
              onChange={(e) => setValidationKey(e.target.value)}
              helperText="Saved on the project and written to validation-key.txt on the next Pi Studio import."
            />
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() =>
                  void saveConfig({
                    piPrivacyUrl: privacyUrl || null,
                    piTermsUrl: termsUrl || null,
                    piValidationKey: validationKey || null,
                  })
                }
              >
                Save listing details
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() => void saveConfig({ piDomainVerified: true })}
              >
                Mark domain verified
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={saving}
                onClick={() => void saveConfig({ piSmokeTestPassed: true })}
              >
                Mark Pi Browser smoke test
              </Button>
            </div>
          </div>
          )}
        </>
      )}
    </Card>
  );
}
