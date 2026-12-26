import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Smartphone } from 'lucide-react';
import {
  PI_BROWSER_FRAME_PRESETS,
  SAMPLE_PI_APP_TEMPLATE,
  frameCallouts,
  frameScale,
  getFramePreset,
  type FrameMetrics,
  type PiBrowserFrameId,
} from '../../lib/piBrowserFramePresets';
import { measurePreviewDocument } from '../../lib/piBrowserFramePresets';

const PI_BAR_HEIGHT = 48;

/**
 * Built-In 390×844 / 375×812 Pi Browser Mobile Frame Simulator for /deploy.
 * Previews a chosen HTML file / bundle index.html, or Cherri's sample template,
 * inside a simulated Pi Browser chrome with iOS safe-area guides.
 */
export default function PiBrowserFrameSimulator() {
  const [presetId, setPresetId] = useState<PiBrowserFrameId>('390x844');
  const [html, setHtml] = useState<string | null>(null);
  const [sourceName, setSourceName] = useState('Cherri sample template');
  const [showSafeAreas, setShowSafeAreas] = useState(true);
  const [metrics, setMetrics] = useState<FrameMetrics | null>(null);
  const [available, setAvailable] = useState(0);
  const [loadError, setLoadError] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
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

  // Scripts are disabled in the preview (Cherri's CSP blocks inline scripts in
  // srcdoc anyway), so the parent measures the same-origin preview DOM directly.
  const srcDoc = useMemo(() => html ?? SAMPLE_PI_APP_TEMPLATE, [html]);

  const measure = () => {
    const doc = iframeRef.current?.contentDocument;
    if (!doc || !doc.documentElement) return;
    setMetrics(measurePreviewDocument(doc));
  };

  useEffect(() => {
    setMetrics(null);
    const t = window.setTimeout(measure, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcDoc, presetId]);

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
      // Inline same-bundle CSS so the sandboxed preview looks like the deployed site.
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
      setSourceName(index.path);
      setLoadError('');
    } catch {
      setLoadError('Could not read that file. Try choosing it again.');
    }
  }

  const scale = frameScale(preset.width, available);
  const callouts = frameCallouts(metrics, preset);
  const contentHeight = preset.height - PI_BAR_HEIGHT;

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
          See your app inside Pi Browser on a phone, with safe-area guides, before you deploy.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Pi Browser device frame">
        {PI_BROWSER_FRAME_PRESETS.map((p) => {
          const selected = p.id === presetId;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => setPresetId(p.id)}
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
          onClick={() => fileRef.current?.click()}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          Preview my HTML
        </button>
        <button
          type="button"
          onClick={() => setShowSafeAreas((v) => !v)}
          aria-pressed={showSafeAreas}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-hairline bg-surface-800 px-3 text-xs font-semibold text-ink hover:border-[#0FB5AE]/40 transition-colors"
        >
          {showSafeAreas ? 'Hide safe-area guides' : 'Show safe-area guides'}
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept=".html,.htm,.css,text/html"
        onChange={(e) => void handleFiles(e)}
        className="hidden"
        aria-label="Choose an HTML file or bundle to preview in the Pi Browser frame"
      />
      {html && (
        <button
          type="button"
          onClick={() => {
            setHtml(null);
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
          {preset.device} · {preset.label} · {sourceName}
        </span>
      </p>

      <div ref={wrapRef} className="w-full overflow-hidden flex justify-center">
        <div style={{ width: preset.width * scale, height: preset.height * scale }} className="relative">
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
            {/* Simulated Pi Browser top bar */}
            <div
              className="relative flex items-end justify-between gap-2 bg-[#161A23] px-4 pb-2"
              style={{ height: PI_BAR_HEIGHT + preset.safeAreaTop - 20 }}
              aria-hidden="true"
            >
              <span className="text-xs font-semibold text-[#0FB5AE]">Pi Browser</span>
              <span className="truncate rounded-full bg-[#0F1117] px-3 py-1 text-xs text-ink-mut">your-app.pi</span>
              <span className="text-xs text-ink-mut">•••</span>
            </div>
            <iframe
              ref={iframeRef}
              title={`Pi Browser preview at ${preset.label}`}
              srcDoc={srcDoc}
              sandbox="allow-same-origin"
              onLoad={measure}
              className="block w-full border-0 bg-white"
              style={{ height: contentHeight - (preset.safeAreaTop - 20) }}
            />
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

      <div className="space-y-2" aria-live="polite">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mut">Readiness callouts</h3>
        {callouts.length === 0 ? (
          <p className="text-xs text-ink-mut">Measuring the preview…</p>
        ) : (
          <ul className="space-y-1.5">
            {callouts.map((c) => (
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
        )}
      </div>
    </section>
  );
}
