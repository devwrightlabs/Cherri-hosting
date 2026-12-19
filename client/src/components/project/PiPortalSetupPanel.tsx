import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Layers,
  ShieldCheck,
} from 'lucide-react';
import Card from '../ui/Card';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Input from '../ui/Input';
import { useToast } from '../ui/Toast';
import { apiClient, extractApiError, API_BASE } from '../../lib/api';
import { openExternal } from '../../lib/openExternal';
import {
  DEVELOP_PI_URL,
  hostedSiteUrl,
  hostedValidationKeyUrl,
  isPlausibleValidationKey,
} from '../../lib/piPortal';

interface HostingCapability {
  id: string;
  label: string;
  detail: string;
}

interface HostingTier {
  id: 'FREE' | 'FULL_STACK';
  name: string;
  paidInPi: boolean;
  summary: string;
  capabilities: HostingCapability[];
}

interface ValidationKeyState {
  key: string | null;
  set: boolean;
  hostedUrl: string;
  validationKeyUrl: string;
  developPiUrl: string;
}

interface PiPortalSetupPanelProps {
  projectId: string;
}

function originForHostedUrls(): string {
  if (API_BASE) return API_BASE.replace(/\/$/, '');
  if (typeof window !== 'undefined') return window.location.origin;
  return '';
}

export default function PiPortalSetupPanel({ projectId }: PiPortalSetupPanelProps) {
  const { success, error: toastError } = useToast();
  const [draftKey, setDraftKey] = useState('');
  const [saved, setSaved] = useState<ValidationKeyState | null>(null);
  const [tiers, setTiers] = useState<HostingTier[]>([]);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState<'match' | 'mismatch' | 'missing' | null>(null);
  const [loadError, setLoadError] = useState('');

  const fallbackHostedUrl = useMemo(
    () => hostedSiteUrl(originForHostedUrls(), projectId),
    [projectId],
  );
  const hostedUrl = saved?.hostedUrl ?? fallbackHostedUrl;
  const validationKeyUrl = saved?.validationKeyUrl ?? hostedValidationKeyUrl(originForHostedUrls(), projectId);

  useEffect(() => {
    let active = true;
    Promise.all([
      apiClient.get<ValidationKeyState>(`/projects/${projectId}/pi-validation-key`),
      apiClient.get<{ tiers: HostingTier[] }>('/hosting/tiers'),
    ])
      .then(([keyRes, tiersRes]) => {
        if (!active) return;
        setSaved(keyRes.data);
        if (keyRes.data.key) setDraftKey(keyRes.data.key);
        setTiers(tiersRes.data.tiers);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(extractApiError(err, 'Could not load Pi Portal setup.'));
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      success(`${label} copied`);
    } catch {
      toastError('Could not copy — select the text and copy it manually.');
    }
  };

  const saveKey = async () => {
    if (!isPlausibleValidationKey(draftKey)) {
      toastError('Paste the full validation key from develop.pi — one unbroken string.');
      return;
    }
    setSaving(true);
    setVerifyResult(null);
    try {
      const { data } = await apiClient.put<ValidationKeyState>(
        `/projects/${projectId}/pi-validation-key`,
        { key: draftKey },
      );
      setSaved(data);
      success('Validation key saved');
    } catch (err: unknown) {
      toastError(extractApiError(err, 'Could not save the validation key.'));
    } finally {
      setSaving(false);
    }
  };

  const verifyLive = async () => {
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(validationKeyUrl, { cache: 'no-store' });
      if (res.status === 404) {
        setVerifyResult('missing');
        return;
      }
      const body = await res.text();
      const expected = (saved?.key ?? draftKey).trim();
      setVerifyResult(body === expected ? 'match' : 'mismatch');
    } catch {
      setVerifyResult('mismatch');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card>
        <div className="flex items-start gap-3 mb-4">
          <span className="shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-xl bg-cherry-500/15 text-cherry-400">
            <KeyRound size={18} />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-ink font-display">Pi Portal setup</h2>
            <p className="text-xs text-ink-mut mt-1 leading-relaxed">
              Paste the validation key from develop.pi. Cherri serves it at your hosted URL so
              Pi can confirm you control this app.
            </p>
          </div>
        </div>

        {loadError && (
          <p className="text-xs text-red-400 mb-3" role="alert">
            {loadError}
          </p>
        )}

        <Input
          label="validation-key.txt"
          name="pi-validation-key"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          placeholder="Paste the key from develop.pi"
          autoComplete="off"
          spellCheck={false}
          helperText="The file is served as plain text with no extra newline."
        />

        <div className="mt-4 flex flex-col sm:flex-row gap-2">
          <Button size="md" onClick={() => void saveKey()} isLoading={saving}>
            Save key
          </Button>
          <Button
            size="md"
            variant="secondary"
            onClick={() => void verifyLive()}
            isLoading={verifying}
            leftIcon={<ShieldCheck size={16} />}
          >
            Verify live
          </Button>
        </div>

        {verifyResult === 'match' && (
          <p className="mt-3 text-xs text-live flex items-center gap-1.5">
            <Check size={14} /> Live file matches the saved key.
          </p>
        )}
        {verifyResult === 'mismatch' && (
          <p className="mt-3 text-xs text-amber-400">
            The live file did not match. Save the key, then verify again.
          </p>
        )}
        {verifyResult === 'missing' && (
          <p className="mt-3 text-xs text-amber-400">
            No key is being served yet. Save the key first.
          </p>
        )}

        <div className="mt-5 space-y-3">
          <CopyField
            label="Hosted app URL — paste this into develop.pi"
            value={hostedUrl}
            onCopy={() => void copy('Hosted URL', hostedUrl)}
          />
          <CopyField
            label="validation-key.txt URL"
            value={validationKeyUrl}
            onCopy={() => void copy('validation-key URL', validationKeyUrl)}
          />
          <div className="flex flex-col sm:flex-row gap-2">
            <Button
              size="md"
              variant="secondary"
              leftIcon={<Copy size={16} />}
              onClick={() => void copy('develop.pi URL', DEVELOP_PI_URL)}
            >
              Copy develop.pi URL
            </Button>
            <Button
              size="md"
              variant="ghost"
              leftIcon={<ExternalLink size={16} />}
              onClick={() => openExternal(DEVELOP_PI_URL)}
            >
              Open develop.pi
            </Button>
          </div>
        </div>
      </Card>

      <Card>
        <div className="flex items-start gap-3 mb-4">
          <span className="shrink-0 inline-flex items-center justify-center w-10 h-10 rounded-xl bg-cherry-500/15 text-cherry-400">
            <Layers size={18} />
          </span>
          <div>
            <h2 className="text-base font-semibold text-ink font-display">Free vs Paid Full-Stack</h2>
            <p className="text-xs text-ink-mut mt-1 leading-relaxed">
              Free covers static hosting and Pi verification. Paid Full-Stack adds a database,
              backend, storage, and secrets, billed in Pi.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {tiers.map((tier) => (
            <div
              key={tier.id}
              className="rounded-xl border border-hairline bg-surface-800/60 p-4"
            >
              <div className="flex items-center justify-between gap-2 mb-2">
                <p className="text-sm font-semibold text-ink">{tier.name}</p>
                <Badge variant={tier.paidInPi ? 'premium' : 'default'}>
                  {tier.paidInPi ? 'Paid in Pi' : 'Free'}
                </Badge>
              </div>
              <p className="text-xs text-ink-mut leading-relaxed mb-3">{tier.summary}</p>
              <ul className="space-y-2">
                {tier.capabilities.map((cap) => (
                  <li key={cap.id} className="text-xs">
                    <p className="text-ink font-medium">{cap.label}</p>
                    <p className="text-ink-mut leading-relaxed">{cap.detail}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function CopyField({
  label,
  value,
  onCopy,
}: {
  label: string;
  value: string;
  onCopy: () => void;
}) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wider text-ink-mut mb-1">{label}</p>
      <div className="flex flex-col sm:flex-row items-stretch gap-2">
        <div className="flex-1 min-w-0 rounded-lg bg-surface-900 border border-hairline px-3 py-2 flex items-center">
          <span className="font-mono text-xs text-ink break-all">{value}</span>
        </div>
        <Button variant="secondary" size="md" onClick={onCopy} leftIcon={<Copy size={16} />}>
          Copy
        </Button>
      </div>
    </div>
  );
}
