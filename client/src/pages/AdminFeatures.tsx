import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, RefreshCw, Shield, ToggleLeft, ToggleRight } from 'lucide-react';
import AppShell from '../components/AppShell';
import { readStoredAdminToken, storeAdminToken } from '../lib/featureFlags';

interface AdminFlag {
  key: string;
  enabled: boolean;
  stage: string;
  compliance_tier: number;
  requires_legal_signoff: boolean;
  legal_signoff_ref: string | null;
  description: string;
  updated_by: string;
  updated_at: string;
}

interface AuditEntry {
  id: string;
  flag_key: string;
  previous_enabled: boolean;
  new_enabled: boolean;
  actor: string;
  reason: string;
  created_at: string;
}

type ViewState = 'locked' | 'loading' | 'error' | 'empty' | 'success';

const TIERS: { tier: 0 | 1 | 2; title: string; note: string }[] = [
  { tier: 0, title: 'Tier 0 — Utility & Craft', note: 'Owner may toggle after Ship Gate.' },
  { tier: 1, title: 'Tier 1 — Monetization (Paused)', note: 'Ships off until explicitly unpaused.' },
  { tier: 2, title: 'Tier 2 — Regulated / Legal-Locked', note: 'Server rejects activation without legal sign-off.' },
];

async function adminFetch(path: string, token: string, init: RequestInit = {}) {
  const res = await fetch(path, {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Admin-Token': token,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  return { res, body };
}

function tier2Locked(flag: AdminFlag): boolean {
  if (flag.compliance_tier !== 2 && !flag.requires_legal_signoff) return false;
  return !(flag.legal_signoff_ref && flag.legal_signoff_ref.trim());
}

export default function AdminFeatures() {
  const [token, setToken] = useState(() => readStoredAdminToken());
  const [draft, setDraft] = useState('');
  const [unlocked, setUnlocked] = useState(() => readStoredAdminToken().length > 0);
  const [state, setState] = useState<ViewState>(() => (readStoredAdminToken().length > 0 ? 'loading' : 'locked'));
  const [flags, setFlags] = useState<AdminFlag[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  // Fail closed until the server says Tier 1 is unpaused.
  const [tier1Paused, setTier1Paused] = useState(true);

  const load = useCallback(async (adminToken: string) => {
    setState('loading');
    setError('');
    try {
      const { res, body } = await adminFetch('/api/admin/features', adminToken);
      if (res.status === 401 || res.status === 403) {
        setUnlocked(false);
        storeAdminToken('');
        setToken('');
        setError(res.status === 403 ? 'Owner access required.' : 'Admin token was rejected.');
        setState('locked');
        return;
      }
      if (!res.ok || !body || typeof body !== 'object') {
        const err = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : 'Could not load feature flags.';
        setError(err === 'ADMIN_UNAVAILABLE' ? 'Admin features are unavailable.' : 'Could not load feature flags.');
        setState('error');
        return;
      }
      const payload = body as { flags?: AdminFlag[]; audit?: AuditEntry[]; tier1_paused?: boolean };
      setTier1Paused(payload.tier1_paused !== false);
      const nextFlags = Array.isArray(payload.flags) ? payload.flags : [];
      const nextAudit = Array.isArray(payload.audit) ? payload.audit : [];
      setFlags(nextFlags);
      setAudit(nextAudit);
      setState(nextFlags.length === 0 ? 'empty' : 'success');
    } catch {
      setError('Could not load feature flags.');
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (unlocked && token) void load(token);
  }, [unlocked, token, load]);

  const onUnlock = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    if (!next) {
      setError('Enter the admin token.');
      return;
    }
    storeAdminToken(next);
    setToken(next);
    setUnlocked(true);
    setDraft('');
  };

  const toggle = async (flag: AdminFlag) => {
    if (tier2Locked(flag) && !flag.enabled) return;
    setBusyKey(flag.key);
    setError('');
    try {
      const { res, body } = await adminFetch(`/api/admin/features/${encodeURIComponent(flag.key)}`, token, {
        method: 'PATCH',
        body: JSON.stringify({ enabled: !flag.enabled, reason: 'owner toggle' }),
      });
      if (!res.ok) {
        const code = body && typeof body === 'object' && 'error' in body ? String((body as { error: unknown }).error) : '';
        setError(code === 'COMPLIANCE_LOCKED' ? 'This flag is compliance locked.' : 'Toggle failed.');
        return;
      }
      await load(token);
    } catch {
      setError('Toggle failed.');
    } finally {
      setBusyKey(null);
    }
  };

  const grouped = useMemo(() => {
    return TIERS.map((section) => ({
      ...section,
      flags: flags.filter((f) => f.compliance_tier === section.tier),
    }));
  }, [flags]);

  return (
    <AppShell title="Features">
      <div className="mx-auto w-full max-w-[430px] min-w-0">
        <header className="mb-4">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">Owner</p>
          <h1 className="mt-1 text-2xl font-bold text-ink font-display">Feature flags</h1>
          <p className="mt-1 text-sm text-ink-mut">Fail-closed toggles. New flags ship off.</p>
        </header>

        {state === 'locked' && (
          <form onSubmit={onUnlock} className="rounded-2xl border border-hairline bg-surface-900 p-4 space-y-3">
            <label htmlFor="feature-admin-token" className="block text-sm font-medium text-ink">
              Admin token
            </label>
            <input
              id="feature-admin-token"
              type="password"
              autoComplete="off"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-hairline bg-[#0F1117] px-3 text-base text-ink"
            />
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            <button
              type="submit"
              className="inline-flex min-h-[44px] min-w-[44px] w-full items-center justify-center rounded-xl bg-[#0FB5AE] px-4 text-sm font-semibold text-[#0F1117]"
            >
              Unlock
            </button>
          </form>
        )}

        {state === 'loading' && (
          <div className="rounded-2xl border border-hairline bg-surface-900 p-4" role="status" aria-live="polite">
            <p className="text-sm text-ink-mut">Loading feature flags…</p>
          </div>
        )}

        {state === 'error' && (
          <div className="rounded-2xl border border-hairline bg-surface-900 p-4 space-y-3" role="alert">
            <p className="text-sm text-ink">{error || 'Could not load feature flags.'}</p>
            <button
              type="button"
              onClick={() => void load(token)}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-2 rounded-xl border border-[#0FB5AE] px-4 text-sm font-semibold text-[#0FB5AE]"
            >
              <RefreshCw aria-hidden="true" className="h-4 w-4" />
              Try again
            </button>
          </div>
        )}

        {state === 'empty' && (
          <div className="rounded-2xl border border-hairline bg-surface-900 p-4 space-y-2">
            <Shield aria-hidden="true" className="h-6 w-6 text-[#0FB5AE]" />
            <h2 className="text-base font-semibold text-ink">No feature flags</h2>
            <p className="text-sm text-ink-mut">Wave 1 has no Cherri flags yet. Nothing is enabled.</p>
          </div>
        )}

        {state === 'success' && (
          <div className="space-y-4">
            {error && <p className="text-sm text-red-400" role="alert">{error}</p>}
            {grouped.map((section) => (
              <section key={section.tier} className="rounded-2xl border border-hairline bg-surface-900 p-4">
                <h2 className="text-sm font-semibold text-ink">{section.title}</h2>
                <p className="mt-0.5 text-xs text-ink-mut">{section.note}</p>
                {section.flags.length === 0 ? (
                  <p className="mt-3 text-sm text-ink-mut">None</p>
                ) : (
                  <ul className="mt-3 space-y-3">
                    {section.flags.map((flag) => {
                      const locked = tier2Locked(flag);
                      const pausedTier1 = tier1Paused && flag.compliance_tier === 1 && !flag.enabled;
                      const disabled = busyKey === flag.key || (locked && !flag.enabled) || pausedTier1;
                      return (
                        <li key={flag.key} className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">{flag.key}</p>
                            <p className="text-xs text-ink-mut">{flag.enabled ? 'On' : 'Off'}{flag.description ? ` · ${flag.description}` : ''}</p>
                            {locked && (
                              <p className="mt-1 inline-flex items-center gap-1 text-xs text-ink-mut">
                                <Lock aria-hidden="true" className="h-3.5 w-3.5" />
                                Legal-locked
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={flag.enabled}
                            aria-label={`Toggle ${flag.key}`}
                            disabled={disabled}
                            onClick={() => void toggle(flag)}
                            className="inline-flex h-11 w-11 min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-hairline bg-[#0F1117] text-[#0FB5AE] disabled:opacity-50"
                          >
                            {flag.enabled ? (
                              <ToggleRight aria-hidden="true" className="h-6 w-6" />
                            ) : (
                              <ToggleLeft aria-hidden="true" className="h-6 w-6" />
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ))}

            <section className="rounded-2xl border border-hairline bg-surface-900 p-4">
              <h2 className="text-sm font-semibold text-ink">Recent audit</h2>
              {audit.length === 0 ? (
                <p className="mt-2 text-sm text-ink-mut">No flips yet.</p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {audit.slice(0, 10).map((entry) => (
                    <li key={entry.id} className="text-xs text-ink-mut">
                      <span className="font-medium text-ink">{entry.flag_key}</span>
                      {' '}
                      {entry.previous_enabled ? 'ON' : 'OFF'}→{entry.new_enabled ? 'ON' : 'OFF'}
                      {' · '}
                      {entry.actor}
                      {' · '}
                      {entry.created_at}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
