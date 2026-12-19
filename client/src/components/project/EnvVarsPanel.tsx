import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import Card from '../ui/Card';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Input from '../ui/Input';
import Skeleton from '../ui/Skeleton';
import EmptyState from '../ui/EmptyState';
import { useToast } from '../ui/Toast';
import {
  extractApiError,
  projectEnvApi,
  type EnvScope,
  type ProjectEnvVar,
} from '../../lib/api';
import { looksLikeSecretKey, parseEnvFile } from '../../lib/parseEnv';

const SCOPES: EnvScope[] = ['all', 'production', 'preview'];
const MASK = '••••••••';

function scopeLabel(scope: EnvScope): string {
  if (scope === 'production') return 'Production';
  if (scope === 'preview') return 'Preview';
  return 'All';
}

function scopeVariant(scope: EnvScope): 'success' | 'info' | 'premium' {
  if (scope === 'production') return 'success';
  if (scope === 'preview') return 'info';
  return 'premium';
}

interface EnvVarsPanelProps {
  projectId: string;
}

export default function EnvVarsPanel({ projectId }: EnvVarsPanelProps) {
  const { success, error: toastError } = useToast();
  const [vars, setVars] = useState<ProjectEnvVar[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectEnvVar | null>(null);
  const [keyName, setKeyName] = useState('');
  const [value, setValue] = useState('');
  const [isSecret, setIsSecret] = useState(true);
  const [scope, setScope] = useState<EnvScope>('all');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [paste, setPaste] = useState('');
  const [importing, setImporting] = useState(false);

  const parsed = useMemo(() => parseEnvFile(paste), [paste]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await projectEnvApi.list(projectId);
      setVars(res.data.vars);
    } catch (err) {
      setLoadError(extractApiError(err, 'Could not load environment variables.'));
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  function openCreate() {
    setEditing(null);
    setKeyName('');
    setValue('');
    setIsSecret(true);
    setScope('all');
    setFormError('');
    setEditorOpen(true);
  }

  function openEdit(row: ProjectEnvVar) {
    setEditing(row);
    setKeyName(row.key);
    setValue(row.isSecret ? '' : row.value);
    setIsSecret(row.isSecret);
    setScope(row.scope);
    setFormError('');
    setEditorOpen(true);
  }

  async function handleSave() {
    setFormError('');
    if (!/^[A-Z_][A-Z0-9_]{0,127}$/.test(keyName)) {
      setFormError('Use A–Z, 0–9, and underscore. Start with a letter or underscore.');
      return;
    }
    if (editing?.isSecret && value.length === 0) {
      setFormError('Enter a new value to replace the stored secret.');
      return;
    }
    setSaving(true);
    try {
      await projectEnvApi.save(projectId, { key: keyName, value, isSecret, scope });
      success(editing ? 'Variable updated' : 'Variable saved');
      setEditorOpen(false);
      setRevealed((prev) => {
        const next = { ...prev };
        if (editing) delete next[editing.id];
        return next;
      });
      await load();
    } catch (err) {
      setFormError(extractApiError(err, 'Could not save this variable.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleReveal(row: ProjectEnvVar) {
    if (revealed[row.id]) {
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
      return;
    }
    setBusyId(row.id);
    try {
      const res = await projectEnvApi.reveal(projectId, row.id);
      setRevealed((prev) => ({ ...prev, [row.id]: res.data.variable.value }));
    } catch (err) {
      toastError(extractApiError(err, 'Could not reveal this secret.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleCopy(row: ProjectEnvVar) {
    try {
      let text = revealed[row.id] ?? row.value;
      if (row.isSecret && !revealed[row.id]) {
        const res = await projectEnvApi.reveal(projectId, row.id);
        text = res.data.variable.value;
        setRevealed((prev) => ({ ...prev, [row.id]: text }));
      }
      await navigator.clipboard.writeText(text);
      success('Value copied');
    } catch (err) {
      toastError(extractApiError(err, 'Could not copy this value.'));
    }
  }

  async function handleDelete(row: ProjectEnvVar) {
    setBusyId(row.id);
    try {
      await projectEnvApi.remove(projectId, row.id);
      success('Variable deleted');
      await load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not delete this variable.'));
    } finally {
      setBusyId(null);
    }
  }

  async function handleImport() {
    if (parsed.entries.length === 0) {
      toastError('Paste at least one KEY=VALUE line.');
      return;
    }
    setImporting(true);
    try {
      for (const entry of parsed.entries) {
        await projectEnvApi.save(projectId, {
          key: entry.key,
          value: entry.value,
          isSecret: looksLikeSecretKey(entry.key),
          scope: 'all',
        });
      }
      success(`Imported ${parsed.entries.length} variable${parsed.entries.length === 1 ? '' : 's'}`);
      setImportOpen(false);
      setPaste('');
      await load();
    } catch (err) {
      toastError(extractApiError(err, 'Could not import those variables.'));
    } finally {
      setImporting(false);
    }
  }

  if (loading) {
    return (
      <Card>
        <Skeleton className="h-5 w-48 mb-4" />
        <Skeleton className="h-12 w-full mb-2" />
        <Skeleton className="h-12 w-full mb-2" />
        <Skeleton className="h-12 w-3/4" />
      </Card>
    );
  }

  if (loadError) {
    return (
      <Card>
        <p className="text-sm text-red-400 mb-4">{loadError}</p>
        <Button variant="secondary" onClick={() => void load()}>
          Retry
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-ink font-display">Environment variables</h2>
          <p className="text-xs text-ink-mut mt-1 leading-relaxed">
            Stored encrypted. Secrets stay masked until you reveal them.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" leftIcon={<Upload size={16} />} onClick={() => setImportOpen(true)}>
            Import .env
          </Button>
          <Button size="sm" leftIcon={<Plus size={16} />} onClick={openCreate}>
            Add variable
          </Button>
        </div>
      </div>

      {vars.length === 0 ? (
        <EmptyState
          icon={<KeyRound size={24} />}
          title="No variables yet"
          description="Add a key, or paste a .env file to import several at once."
          action={<Button onClick={openCreate}>Add variable</Button>}
        />
      ) : (
        <div className="space-y-3">
          {vars.map((row) => {
            const shown = row.isSecret ? revealed[row.id] ?? MASK : row.value;
            const isRevealed = Boolean(revealed[row.id]);
            return (
              <Card key={row.id} padding="sm">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <span className="font-mono text-sm text-ink break-all">{row.key}</span>
                      <Badge variant={scopeVariant(row.scope)}>{scopeLabel(row.scope)}</Badge>
                      {row.isSecret && <Badge variant="warning">Secret</Badge>}
                    </div>
                    <p className="font-mono text-xs text-ink-mut break-all">{shown || '—'}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {row.isSecret && (
                    <Button
                      size="sm"
                      variant="secondary"
                      isLoading={busyId === row.id}
                      leftIcon={isRevealed ? <EyeOff size={16} /> : <Eye size={16} />}
                      onClick={() => void handleReveal(row)}
                    >
                      {isRevealed ? 'Hide' : 'Reveal'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    leftIcon={<Copy size={16} />}
                    onClick={() => void handleCopy(row)}
                  >
                    Copy
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(row)}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    isLoading={busyId === row.id}
                    leftIcon={<Trash2 size={16} />}
                    onClick={() => void handleDelete(row)}
                  >
                    Delete
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {editorOpen && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-md" padding="lg">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-ink">
                {editing ? 'Edit variable' : 'Add variable'}
              </h3>
              <button
                type="button"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-ink-mut"
                onClick={() => setEditorOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-4">
              <Input
                label="Key"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value.toUpperCase())}
                placeholder="API_KEY"
                disabled={Boolean(editing)}
                autoCapitalize="characters"
              />
              <Input
                label="Value"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={editing?.isSecret ? 'Enter a new secret value' : 'Value'}
                type={isSecret ? 'password' : 'text'}
              />
              <div>
                <p className="text-xs font-medium text-ink-mut mb-2">Scope</p>
                <div className="flex flex-wrap gap-2">
                  {SCOPES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setScope(s)}
                      className={`min-h-[44px] px-4 rounded-xl text-sm border ${
                        scope === s
                          ? 'border-gold bg-gold/15 text-ink'
                          : 'border-hairline bg-surface-800 text-ink-mut'
                      }`}
                    >
                      {scopeLabel(s)}
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-3 min-h-[44px] text-sm text-ink">
                <input
                  type="checkbox"
                  checked={isSecret}
                  onChange={(e) => setIsSecret(e.target.checked)}
                  className="h-5 w-5 accent-cherry-500"
                />
                Treat as secret
              </label>
              {formError && <p className="text-xs text-red-400">{formError}</p>}
              <div className="flex flex-wrap gap-2">
                <Button isLoading={saving} onClick={() => void handleSave()}>
                  Save variable
                </Button>
                <Button variant="ghost" onClick={() => setEditorOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {importOpen && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/60 p-4">
          <Card className="w-full max-w-md" padding="lg">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-ink">Import .env</h3>
              <button
                type="button"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-ink-mut"
                onClick={() => setImportOpen(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-xs text-ink-mut mb-3 leading-relaxed">
              Paste KEY=VALUE lines. Comments and blank lines are skipped.
            </p>
            <textarea
              value={paste}
              onChange={(e) => setPaste(e.target.value)}
              rows={8}
              className="w-full rounded-xl bg-surface-800 border border-surface-600 px-4 py-3 text-sm text-ink font-mono focus:outline-none focus:ring-2 focus:ring-cherry-500"
              placeholder={'API_URL=https://example.com\nAPI_KEY=replace-me'}
            />
            {paste.trim() && (
              <p className="text-xs text-ink-mut mt-2">
                {parsed.entries.length} ready to save
                {parsed.errors.length > 0 ? ` · ${parsed.errors.length} skipped` : ''}
              </p>
            )}
            {parsed.errors.length > 0 && (
              <ul className="mt-2 text-xs text-amber-400 space-y-1">
                {parsed.errors.slice(0, 4).map((err) => (
                  <li key={err}>{err}</li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button isLoading={importing} onClick={() => void handleImport()}>
                Save imported keys
              </Button>
              <Button variant="ghost" onClick={() => setImportOpen(false)}>
                Cancel
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
