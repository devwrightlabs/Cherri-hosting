import { useMemo, useRef, useState } from 'react';
import { Globe, RotateCcw } from 'lucide-react';
import { AlertTriangle, CheckCircle2, Copy, ShieldCheck, XCircle } from 'lucide-react';
import Skeleton from '../ui/Skeleton';
import {
  LIVE_INSPECT_ALLOWLIST_ERROR,
  isAllowedLiveInspectUrl,
  isLiveInspectResult,
  liveResultToPastedHeaders,
  liveInspectIncompleteNotice,
  normalizeLiveInspectInput,
  type LiveInspectResult,
} from '../../lib/liveReadinessInspect';
import {
  inspectPiNetReadiness,
  SANDBOX_PI_INIT_SNIPPET,
  SAMPLE_BROKEN_FILES,
  SAMPLE_BROKEN_HEADERS,
  SAMPLE_READY_FILES,
  SAMPLE_READY_HEADERS,
  type BundleFileInput,
  type ReadinessStatus,
} from '../../lib/pinetReadinessInspector';
import { useToast } from '../ui/Toast';

const TEXT_FILE = /\.(html?|js|mjs|cjs|ts|txt|json|css)$|(^|\/)_(headers|redirects|worker\.js)$/i;

const STATUS_STYLE: Record<ReadinessStatus, { chip: string; text: string; label: string }> = {
  pass: { chip: 'border-[#0FB5AE]/40 bg-[#0FB5AE]/15 text-[#0FB5AE]', text: 'text-[#0FB5AE]', label: 'Pass' },
  warn: { chip: 'border-amber-500/40 bg-amber-500/15 text-amber-300', text: 'text-amber-300', label: 'Warn' },
  fail: { chip: 'border-red-500/40 bg-red-500/15 text-red-300', text: 'text-red-300', label: 'Fail' },
};

function StatusIcon({ status }: { status: ReadinessStatus }) {
  if (status === 'pass') return <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />;
  if (status === 'warn') return <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />;
  return <XCircle size={18} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function SnippetBlock({
  title,
  code,
  onCopied,
}: {
  title: string;
  code: string;
  onCopied: (ok: boolean, title: string) => void;
}) {
  return (
    <div className="rounded-xl border border-hairline bg-[#0F1117] p-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-ink">{title}</p>
        <button
          type="button"
          onClick={() => void copyText(code).then((ok) => onCopied(ok, title))}
          className="inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-xl border border-[#0FB5AE]/40 bg-[#0FB5AE]/10 px-3 text-xs font-semibold text-[#0FB5AE] hover:bg-[#0FB5AE]/20 transition-colors"
          aria-label={`Copy ${title} fix snippet`}
        >
          <Copy size={14} aria-hidden="true" />
          <span>Copy</span>
        </button>
      </div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-surface-900 p-2.5 font-mono text-xs leading-relaxed text-ink-mut">
        {code}
      </pre>
    </div>
  );
}

/**
 * 1-Click Pi Browser & PiNet Readiness Inspector panel for /deploy.
 */
export default function PiNetReadinessInspector() {
  const [pasted, setPasted] = useState('');
  const [files, setFiles] = useState<BundleFileInput[]>([]);
  const [bundleName, setBundleName] = useState('');
  const [ran, setRan] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { success, error } = useToast();

  const [liveUrl, setLiveUrl] = useState('');
  const [liveState, setLiveState] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [liveError, setLiveError] = useState('');
  const [liveResult, setLiveResult] = useState<LiveInspectResult | null>(null);
  const liveRequestId = useRef(0);

  const report = useMemo(
    () => inspectPiNetReadiness({ pastedText: pasted, files }),
    [pasted, files],
  );

  async function inspectLiveUrl() {
    const target = normalizeLiveInspectInput(liveUrl);
    if (!target) {
      setLiveState('error');
      setLiveError('Enter a public https:// URL on *.pages.dev or *.pinet.com first.');
      return;
    }
    if (!isAllowedLiveInspectUrl(target)) {
      setLiveState('error');
      setLiveError(LIVE_INSPECT_ALLOWLIST_ERROR);
      return;
    }
    const id = ++liveRequestId.current;
    setLiveState('loading');
    setLiveError('');
    try {
      const res = await fetch('/api/readiness/inspect', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ url: target }),
      });
      const data: unknown = await res.json().catch(() => null);
      if (id !== liveRequestId.current) return;
      if (!res.ok || !isLiveInspectResult(data)) {
        const msg = data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
          ? (data as { error: string }).error
          : 'The live check did not finish.';
        setLiveState('error');
        setLiveError(msg);
        return;
      }
      setLiveResult(data);
      setPasted(liveResultToPastedHeaders(data));
      setFiles([]);
      setBundleName('Live URL: ' + data.url);
      setRan(true);
      setLiveState('success');
    } catch {
      if (id !== liveRequestId.current) return;
      setLiveState('error');
      setLiveError('The live check could not reach Cherri.');
    }
  }

  async function handleBundle(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length === 0) return;
    const next: BundleFileInput[] = [];
    for (const f of list) {
      const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
      if (TEXT_FILE.test(path) && f.size < 1_500_000) {
        try {
          next.push({ path, content: await f.text() });
          continue;
        } catch {
          /* fall through to path-only */
        }
      }
      next.push({ path });
    }
    setFiles(next);
    const first = next[0]?.path.split('/')[0] ?? '';
    setBundleName(next.length > 1 && first ? `${first} (${next.length} files)` : `${next.length} file${next.length === 1 ? '' : 's'}`);
    setRan(true);
  }

  function loadSample(kind: 'ready' | 'broken') {
    if (kind === 'ready') {
      setPasted(SAMPLE_READY_HEADERS);
      setFiles(SAMPLE_READY_FILES);
      setBundleName('Sample: PiNet-ready app');
    } else {
      setPasted(SAMPLE_BROKEN_HEADERS);
      setFiles(SAMPLE_BROKEN_FILES);
      setBundleName('Sample: app with PiNet issues');
    }
    setRan(true);
  }

  function onCopied(ok: boolean, title: string) {
    if (ok) success(`Copied ${title} fix snippet`);
    else error('Could not copy — select the snippet text and copy it manually.');
  }

  const overall = STATUS_STYLE[report.overall];

  return (
    <section
      aria-labelledby="pinet-inspector-heading"
      className="rounded-3xl border border-[#0FB5AE]/25 bg-surface-900/90 p-5 space-y-4"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">PiNet readiness</p>
        <h2 id="pinet-inspector-heading" className="font-display text-lg font-bold text-ink">
          1-Click Pi Browser &amp; PiNet Readiness Inspector
        </h2>
        <p className="text-xs leading-relaxed text-ink-mut">
          Paste your response headers, <span className="font-mono">_headers</span> or{' '}
          <span className="font-mono">pages/_worker.js</span>, or pick your built bundle. Cherri checks PiNet
          framing, CSP, validation key, sandbox sign-in and robots headers, then gives you copyable fixes.
        </p>
      </div>

      <form
        className="space-y-2 rounded-2xl border border-hairline bg-[#0F1117] p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void inspectLiveUrl();
        }}
        aria-labelledby="pinet-live-label"
      >
        <label id="pinet-live-label" htmlFor="pinet-live-url" className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Globe size={14} className="text-[#0FB5AE]" aria-hidden="true" />
          Inspect live URL
        </label>
        <p className="text-xs leading-relaxed text-ink-mut">
          Read-only check of a deployed site. Only public <span className="font-mono">https://</span>{' '}
          <span className="font-mono">*.pages.dev</span> and <span className="font-mono">*.pinet.com</span> URLs are allowed.
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="pinet-live-url"
            type="url"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={liveUrl}
            onChange={(e) => setLiveUrl(e.target.value)}
            placeholder="https://your-app.pages.dev"
            className="min-h-[48px] w-full min-w-0 flex-1 rounded-xl border border-surface-600 bg-surface-900 px-3 font-mono text-xs text-ink placeholder:text-ink-mut/60 focus:outline-none focus:border-[#0FB5AE]/60 focus:ring-2 focus:ring-[#0FB5AE]/40"
          />
          <button
            type="submit"
            disabled={liveState === 'loading'}
            className="inline-flex min-h-[48px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#0FB5AE] px-4 text-sm font-semibold text-[#0F1117] transition-colors hover:bg-[#0FB5AE]/90 disabled:opacity-70"
          >
            <Globe size={16} aria-hidden="true" />
            Inspect live URL
          </button>
        </div>

        {liveState === 'loading' && (
          <div className="space-y-2 pt-1" role="status" aria-live="polite" aria-label="Inspecting live URL" data-live-inspect-state="loading">
            <Skeleton className="h-12 w-full rounded-xl" />
            <Skeleton className="h-10 w-full rounded-xl" />
            <Skeleton className="h-10 w-5/6 rounded-xl" />
          </div>
        )}

        {liveState === 'error' && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3" role="alert" data-live-inspect-state="error">
            <XCircle size={18} className="mt-0.5 shrink-0 text-red-400" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="text-xs font-semibold text-ink">Could not inspect that URL</p>
              <p className="text-xs leading-relaxed text-ink-mut">
                {liveError} Your pasted headers and bundle are safe and unchanged.
              </p>
              <button
                type="button"
                onClick={() => void inspectLiveUrl()}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#0FB5AE]/40 bg-[#0FB5AE]/10 px-3 text-xs font-semibold text-[#0FB5AE] hover:bg-[#0FB5AE]/20 transition-colors"
              >
                <RotateCcw size={14} aria-hidden="true" />
                Retry
              </button>
            </div>
          </div>
        )}

        {liveState === 'success' && liveResult && (
          <div className="rounded-xl border border-[#0FB5AE]/30 bg-[#0FB5AE]/10 p-3" role="status" aria-live="polite" data-live-inspect-state="success">
            <p className="text-xs font-semibold text-ink">
              {liveInspectIncompleteNotice(liveResult) ? 'Live check incomplete' : 'Live check complete'}
            </p>
            <p className="mt-1 break-all text-xs leading-relaxed text-ink-mut">
              <span className="font-mono">{liveResult.url}</span> answered {liveResult.status}. /validation-key.txt answered{' '}
              {liveResult.validationKey?.status || 'no response'}
              {liveResult.validationKey?.contentType ? ' (' + liveResult.validationKey.contentType + ')' : ''}. Results are in the scorecard below.
            </p>
            {liveInspectIncompleteNotice(liveResult) && (
              <p className="mt-1 text-xs leading-relaxed text-amber-400" data-live-inspect-incomplete="true">
                {liveInspectIncompleteNotice(liveResult)}
              </p>
            )}
          </div>
        )}
      </form>

      <div className="space-y-2">
        <label htmlFor="pinet-headers-input" className="block text-xs font-semibold text-ink">
          Paste headers or config
        </label>
        <textarea
          id="pinet-headers-input"
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={5}
          spellCheck={false}
          placeholder={'HTTP/2 200\ncontent-security-policy: ...\nx-frame-options: DENY'}
          className="w-full rounded-xl border border-surface-600 bg-[#0F1117] px-3 py-2.5 font-mono text-xs text-ink placeholder:text-ink-mut/60 focus:outline-none focus:border-[#0FB5AE]/60 focus:ring-2 focus:ring-[#0FB5AE]/40"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          Choose bundle files
        </button>
        <button
          type="button"
          onClick={() => setRan(true)}
          className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-[#0FB5AE] px-3 text-sm font-semibold text-[#0F1117] hover:bg-[#0FB5AE]/90 transition-colors"
        >
          <ShieldCheck size={16} aria-hidden="true" />
          Run 1-click check
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        onChange={(e) => void handleBundle(e)}
        className="hidden"
        aria-label="Choose bundle files to inspect for PiNet readiness"
      />

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => loadSample('ready')}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-medium text-ink-mut hover:text-ink transition-colors"
        >
          Try a ready sample
        </button>
        <button
          type="button"
          onClick={() => loadSample('broken')}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-medium text-ink-mut hover:text-ink transition-colors"
        >
          Try a sample with issues
        </button>
        {(pasted || files.length > 0) && (
          <button
            type="button"
            onClick={() => {
              setPasted('');
              setFiles([]);
              setBundleName('');
              setRan(false);
            }}
            className="inline-flex min-h-[44px] items-center rounded-xl px-3 text-xs font-medium text-ink-mut underline underline-offset-4 hover:text-ink"
          >
            Clear
          </button>
        )}
      </div>
      {bundleName && <p className="text-xs text-ink-mut">Bundle: {bundleName}</p>}

      {ran && (
        <div className="space-y-3" aria-live="polite">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-hairline bg-[#0F1117] p-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink">{report.verdict}</p>
              <p className="mt-0.5 text-xs text-ink-mut">
                {report.counts.pass} pass · {report.counts.warn} warn · {report.counts.fail} fail
              </p>
            </div>
            <span className={`shrink-0 rounded-full border px-3 py-1 text-xs font-semibold ${overall.chip}`}>
              {overall.label} · {report.score}/100
            </span>
          </div>

          <ul className="space-y-2">
            {report.checks.map((check) => (
              <li key={check.id} className="flex items-start gap-2.5 rounded-xl border border-hairline bg-surface-800/60 p-3">
                <StatusIcon status={check.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-semibold text-ink">{check.label}</p>
                    <span className={`shrink-0 text-xs font-semibold uppercase ${STATUS_STYLE[check.status].text}`}>
                      {STATUS_STYLE[check.status].label}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-ink-mut break-words">{check.detail}</p>
                </div>
              </li>
            ))}
          </ul>

          <div className="space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">1-click copyable fixes</h3>
            <SnippetBlock title="_headers" code={report.headersSnippet} onCopied={onCopied} />
            <SnippetBlock title="pages/_worker.js" code={report.workerSnippet} onCopied={onCopied} />
            {report.gaps.includes('sandbox-pi-init') && (
              <SnippetBlock title="sandbox Pi.init" code={SANDBOX_PI_INIT_SNIPPET} onCopied={onCopied} />
            )}
          </div>
        </div>
      )}
    </section>
  );
}
