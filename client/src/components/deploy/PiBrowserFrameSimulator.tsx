import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Smartphone } from 'lucide-react';
import {
  PI_BROWSER_FRAME_PRESETS,
  SAMPLE_PI_APP_TEMPLATE,
  analyzePreviewSource,
  frameCallouts,
  frameScale,
  getFramePreset,
  livePreviewSandbox,
  measurePreviewDocument,
  type FrameMetrics,
  type PiBrowserFrameId,
} from '../../lib/piBrowserFramePresets';
import {
  isAllowedLiveInspectUrl,
  isLiveInspectResult,
  normalizeLiveInspectInput,
  previewFramingDecision,
  type PreviewFramingDecision,
} from '../../lib/liveReadinessInspect';

const PI_BAR_HEIGHT = 48;

function DeviceFrame({
  presetId,
  srcDoc,
  liveUrl,
  showSafeAreas,
  available,
  embedBlocked,
  onMetrics,
}: {
  presetId: PiBrowserFrameId;
  srcDoc: string;
  liveUrl: string | null;
  showSafeAreas: boolean;
  available: number;
  embedBlocked?: boolean;
  onMetrics?: (m: FrameMetrics | null) => void;
}) {
  const preset = getFramePreset(presetId);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const scale = frameScale(preset.width, available);
  const contentHeight = preset.height - PI_BAR_HEIGHT;

  const measure = () => {
    if (liveUrl) {
      onMetrics?.(null);
      return;
    }
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !doc.documentElement) return;
    onMetrics?.(measurePreviewDocument(doc));
  };

  useEffect(() => {
    onMetrics?.(null);
    const t = window.setTimeout(measure, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcDoc, presetId, liveUrl]);

  return (
    <div className="flex flex-col items-center gap-1">
      <p className="text-xs font-semibold text-ink-mut">
        {preset.label} · {preset.device}
      </p>
      <div style={{ width: preset.width * scale, height: preset.height * scale }} className="relative max-w-full">
        <div
          className="absolute left-0 top-0 overflow-hidden rounded-[36px] border-[6px] border-surface-700 bg-[#0F1117] shadow-card"
          style={{
            width: preset.width,
            height: preset.height,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
          data-testid="pi-browser-frame"
          data-frame={preset.id}
        >
          <div
            className="relative flex items-end justify-between gap-2 bg-[#161A23] px-4 pb-2"
            style={{ height: PI_BAR_HEIGHT + preset.safeAreaTop - 20 }}
            aria-hidden="true"
          >
            <span className="text-xs font-semibold text-[#0FB5AE]">Pi Browser</span>
            <span className="truncate rounded-full bg-[#0F1117] px-3 py-1 text-xs text-ink-mut">
              {liveUrl ? new URL(liveUrl).hostname : 'your-app.pi'}
            </span>
            <span className="text-xs text-ink-mut">•••</span>
          </div>
          {liveUrl && embedBlocked ? (
            <div
              data-testid="live-preview-blocked"
              className="flex items-center justify-center bg-white px-4 text-center text-sm text-[#0F1117]"
              style={{ height: contentHeight - (preset.safeAreaTop - 20) }}
            >
              This site refuses to be shown inside Cherri. Use Open in new tab.
            </div>
          ) : liveUrl ? (
            <iframe
              ref={iframeRef}
              title={`Pi Browser live preview at ${preset.label}`}
              src={liveUrl}
              sandbox={livePreviewSandbox(liveUrl, typeof window !== 'undefined' ? window.location.origin : null)}
              data-preview-origin="live"
              referrerPolicy="no-referrer"
              className="block w-full border-0 bg-white"
              style={{ height: contentHeight - (preset.safeAreaTop - 20) }}
            />
          ) : (
            <iframe
              ref={iframeRef}
              title={`Pi Browser preview at ${preset.label}`}
              srcDoc={srcDoc}
              sandbox="allow-same-origin"
              onLoad={measure}
              className="block w-full border-0 bg-white"
              style={{ height: contentHeight - (preset.safeAreaTop - 20) }}
            />
          )}
          {showSafeAreas && (
            <div className="pointer-events-none absolute inset-0" aria-hidden="true">
              <div
                className="absolute inset-x-0 top-0 border-b border-dashed border-[#0FB5AE]/70 bg-[#0FB5AE]/10"
                style={{ height: preset.safeAreaTop }}
              >
                <span className="absolute bottom-0.5 right-2 text-xs text-[#0FB5AE]">safe area top</span>
              </div>
              <div
                className="absolute inset-x-0 bottom-0 border-t border-dashed border-[#0FB5AE]/70 bg-[#0FB5AE]/10"
                style={{ height: preset.safeAreaBottom }}
              >
                <span className="absolute left-1/2 top-1 -translate-x-1/2 text-xs text-[#0FB5AE]">home indicator</span>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Built-In 390×844 / 375×812 Pi Browser Mobile Frame Simulator for /deploy.
 * Previews a chosen HTML file / bundle index.html, Cherri's sample template,
 * or a live *.pages.dev / *.pinet.com URL inside simulated Pi Browser chrome.
 * Compare mode shows both phone sizes at once.
 */
export default function PiBrowserFrameSimulator() {
  const [presetId, setPresetId] = useState<PiBrowserFrameId>('390x844');
  const [compareBoth, setCompareBoth] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState('Cherri sample template');
  const [showSafeAreas, setShowSafeAreas] = useState(true);
  const [metrics, setMetrics] = useState<FrameMetrics | null>(null);
  const [metricsSmall, setMetricsSmall] = useState<FrameMetrics | null>(null);
  const [available, setAvailable] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [liveInput, setLiveInput] = useState('');
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveError, setLiveError] = useState('');
  const [framing, setFraming] = useState<PreviewFramingDecision | null>(null);
  const inspectSeq = useRef(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const preset = getFramePreset(presetId);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setAvailable(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const srcDoc = useMemo(() => html ?? SAMPLE_PI_APP_TEMPLATE, [html]);
  const sourceChecks = useMemo(() => (liveUrl ? [] : analyzePreviewSource(srcDoc)), [srcDoc, liveUrl]);

  async function handleFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (list.length === 0) return;
    const named = list.map((f) => ({
      file: f,
      path: ((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name).replace(/\\/g, '/'),
    }));
    const index =
      named.find((n) => n.path.toLowerCase() === 'index.html') ??
      named
        .filter((n) => /(^|\/)index\.html?$/i.test(n.path))
        .sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0] ??
      named.find((n) => /\.html?$/i.test(n.path));
    if (!index) {
      setLoadError('No index.html found in that selection. Choose an HTML file or a folder that contains one.');
      return;
    }
    try {
      let text = await index.file.text();
      const dir = index.path.includes('/') ? index.path.slice(0, index.path.lastIndexOf('/') + 1) : '';
      const cssLinks = Array.from(text.matchAll(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/gi));
      for (const m of cssLinks) {
        const href = m[1].replace(/^\.\//, '').replace(/^\//, '');
        const css = named.find((n) => n.path === dir + href || n.path.endsWith('/' + href) || n.path === href);
        if (css) {
          const cssText = await css.file.text();
          text = text.replace(m[0], `<style>${cssText}</style>`);
        }
      }
      setHtml(text);
      setLiveUrl(null);
      setFraming(null);
      inspectSeq.current += 1;
      setSourceName(index.path);
      setLoadError('');
    } catch {
      setLoadError('Could not read that file. Try choosing it again.');
    }
  }

  async function previewLiveUrl() {
    const normalized = normalizeLiveInspectInput(liveInput);
    if (!isAllowedLiveInspectUrl(normalized)) {
      setLiveError('Only public https://*.pages.dev, https://*.pinet.com, https://movebox.devwrightlabs.workers.dev, and https://scopelock.devwrightlabs.workers.dev URLs can be previewed here.');
      return;
    }
    setLiveError('');
    setLiveUrl(normalized);
    setSourceName(new URL(normalized).hostname);
    const seq = ++inspectSeq.current;
    setFraming({ framing: 'unknown', reason: 'Checking whether this site allows Cherri to show it inside the preview…' });
    try {
      const res = await fetch('/api/readiness/inspect?url=' + encodeURIComponent(normalized), {
        headers: { accept: 'application/json' },
      });
      const body: unknown = await res.json().catch(() => null);
      if (seq !== inspectSeq.current) return;
      if (!res.ok || !isLiveInspectResult(body)) {
        setFraming({
          framing: 'unknown',
          reason: 'Cherri could not check whether this site allows embedding. If the preview stays blank, open it in a new tab.',
        });
        return;
      }
      setFraming(
        previewFramingDecision({
          targetUrl: body.url || normalized,
          embedderOrigin: window.location.origin,
          csp: body.headers.csp,
          xFrameOptions: body.headers.xFrameOptions,
          status: body.status,
          redirected: body.redirected,
        }),
      );
    } catch {
      if (seq !== inspectSeq.current) return;
      setFraming({
        framing: 'unknown',
        reason: 'Cherri could not check whether this site allows embedding. If the preview stays blank, open it in a new tab.',
      });
    }
  }

  const callouts = frameCallouts(metrics, compareBoth ? getFramePreset('390x844') : preset);
  const calloutsSmall = compareBoth ? frameCallouts(metricsSmall, getFramePreset('375x812')) : [];
  const slotWidth = compareBoth && available > 0 ? Math.max(140, (available - 12) / 2) : available;

  return (
    <section
      aria-labelledby="pi-frame-sim-heading"
      className="rounded-3xl border border-[#0FB5AE]/25 bg-surface-900/90 p-5 space-y-4"
    >
      <div className="space-y-1">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#0FB5AE]">Mobile preview</p>
        <h2 id="pi-frame-sim-heading" className="font-display text-lg font-bold text-ink">
          Pi Browser Mobile Frame Simulator
        </h2>
        <p className="text-xs leading-relaxed text-ink-mut">
          Your app can look fine on a laptop and still overflow, hide buttons under the notch, or shrink text on a
          phone. Preview it inside Pi Browser at 390×844 and 375×812 before you deploy.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Pi Browser device frame">
        {PI_BROWSER_FRAME_PRESETS.map((p) => {
          const selected = !compareBoth && p.id === presetId;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => {
                setCompareBoth(false);
                setPresetId(p.id);
              }}
              className={`flex min-h-[52px] flex-col items-center justify-center rounded-xl border px-2 py-1.5 transition-colors ${
                selected
                  ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]'
                  : 'border-hairline bg-surface-800 text-ink-mut hover:text-ink'
              }`}
            >
              <span className="font-mono text-sm font-semibold">{p.label}</span>
              <span className="text-xs">{p.device}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => setCompareBoth((v) => !v)}
          aria-pressed={compareBoth}
          className={`inline-flex min-h-[44px] items-center justify-center rounded-xl border px-3 text-xs font-semibold transition-colors ${
            compareBoth ? 'border-[#0FB5AE] bg-[#0FB5AE]/15 text-[#0FB5AE]' : 'border-hairline bg-surface-800 text-ink'
          }`}
        >
          {compareBoth ? 'Show one phone' : 'Compare both phones'}
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          Preview my HTML
        </button>
      </div>
      <button
        type="button"
        onClick={() => setShowSafeAreas((v) => !v)}
        aria-pressed={showSafeAreas}
        className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
      >
        {showSafeAreas ? 'Hide safe-area guides' : 'Show safe-area guides'}
      </button>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept=".html,.htm,.css,text/html"
        onChange={(e) => void handleFiles(e)}
        className="hidden"
        aria-label="Choose an HTML file or bundle to preview in the Pi Browser frame"
      />

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          previewLiveUrl();
        }}
      >
        <label htmlFor="pi-frame-live-url" className="sr-only">
          Live app URL to preview
        </label>
        <input
          id="pi-frame-live-url"
          type="text"
          inputMode="url"
          value={liveInput}
          onChange={(e) => setLiveInput(e.target.value)}
          placeholder="your-app.pages.dev"
          className="min-h-[44px] flex-1 rounded-xl border border-hairline bg-surface-800 px-3 text-sm text-ink"
        />
        <button
          type="submit"
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#0FB5AE] px-4 text-xs font-semibold text-[#0F1117]"
        >
          Preview live URL
        </button>
      </form>
      {liveError && (
        <p className="text-xs text-red-300" role="alert">
          {liveError}
        </p>
      )}
      {liveUrl && (
        <div className="space-y-2">
          <p className="text-xs leading-relaxed text-ink-mut" data-testid="live-preview-framing">
            {framing?.framing === 'blocked'
              ? framing.reason
              : framing?.framing === 'unknown'
                ? framing.reason
                : 'Live preview runs the deployed page inside this frame. If it stays blank, open it in a new tab, or use Preview my HTML instead. Tap-target measurements only run on uploaded HTML.'}
          </p>
          <a
            href={liveUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="live-preview-open-tab"
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-4 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40"
          >
            Open in new tab
          </a>
        </div>
      )}

      {(html || liveUrl) && (
        <button
          type="button"
          onClick={() => {
            setHtml(null);
            setLiveUrl(null);
            setLiveInput('');
            setSourceName('Cherri sample template');
          }}
          className="inline-flex min-h-[44px] items-center text-xs font-medium text-[#0FB5AE] underline underline-offset-4"
        >
          Use Cherri sample template
        </button>
      )}
      {loadError && (
        <p className="text-xs text-red-300" role="alert">
          {loadError}
        </p>
      )}

      <p className="flex items-center gap-1.5 text-xs text-ink-mut">
        <Smartphone size={14} className="text-[#0FB5AE]" aria-hidden="true" />
        <span className="truncate">
          {compareBoth ? '390×844 + 375×812' : `${preset.device} · ${preset.label}`} · {sourceName}
        </span>
      </p>

      <div ref={wrapRef} className="w-full overflow-hidden">
        {compareBoth ? (
          <div className="grid grid-cols-2 gap-3">
            <DeviceFrame
              presetId="390x844"
              srcDoc={srcDoc}
              liveUrl={liveUrl}
              embedBlocked={framing?.framing === 'blocked'}
              showSafeAreas={showSafeAreas}
              available={slotWidth}
              onMetrics={setMetrics}
            />
            <DeviceFrame
              presetId="375x812"
              srcDoc={srcDoc}
              liveUrl={liveUrl}
              embedBlocked={framing?.framing === 'blocked'}
              showSafeAreas={showSafeAreas}
              available={slotWidth}
              onMetrics={setMetricsSmall}
            />
          </div>
        ) : (
          <div className="flex justify-center">
            <DeviceFrame
              presetId={presetId}
              srcDoc={srcDoc}
              liveUrl={liveUrl}
              embedBlocked={framing?.framing === 'blocked'}
              showSafeAreas={showSafeAreas}
              available={available}
              onMetrics={setMetrics}
            />
          </div>
        )}
      </div>

      <div className="space-y-2" aria-live="polite">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">Readiness callouts</h3>
        {liveUrl ? (
          <p className="text-xs text-ink-mut">Live pages are shown visually. Upload the HTML to measure overflow and tap targets.</p>
        ) : callouts.length === 0 ? (
          <p className="text-xs text-ink-mut">Measuring the preview…</p>
        ) : (
          <ul className="space-y-1.5">
            {(compareBoth
              ? [
                  ...callouts.map((c) => ({ ...c, key: '390-' + c.id, prefix: '390×844: ' })),
                  ...calloutsSmall.map((c) => ({ ...c, key: '375-' + c.id, prefix: '375×812: ' })),
                ]
              : callouts.map((c) => ({ ...c, key: c.id, prefix: '' }))
            ).map((c) => (
              <li key={c.key} className="flex items-start gap-2 rounded-xl border border-hairline bg-surface-800/60 px-3 py-2 text-xs">
                {c.status === 'pass' ? (
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
                ) : (
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                )}
                <span className="min-w-0 flex-1 leading-relaxed text-ink break-words">
                  {c.prefix}
                  {c.message}
                </span>
              </li>
            ))}
          </ul>
        )}
        {sourceChecks.length > 0 && (
          <>
            <h3 className="pt-1 text-xs font-semibold uppercase tracking-wider text-ink-mut">Pi Browser fit checks</h3>
            <ul className="space-y-1.5">
              {sourceChecks.map((c) => (
                <li key={c.id} className="flex items-start gap-2 rounded-xl border border-hairline bg-surface-800/60 px-3 py-2 text-xs">
                  {c.status === 'pass' ? (
                    <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-[#0FB5AE]" aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={16} className="mt-0.5 shrink-0 text-amber-400" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 leading-relaxed text-ink break-words">{c.message}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
