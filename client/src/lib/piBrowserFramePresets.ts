/**
 * Built-in Pi Browser mobile frame simulator presets (Cherri Hosting P2).
 */

export type PiBrowserFrameId = '390x844' | '375x812';

export interface PiBrowserFramePreset {
  id: PiBrowserFrameId;
  width: number;
  height: number;
  label: string;
  device: string;
  /** Simulated iOS safe-area insets in CSS px. */
  safeAreaTop: number;
  safeAreaBottom: number;
}

export const PI_BROWSER_FRAME_PRESETS: PiBrowserFramePreset[] = [
  {
    id: '390x844',
    width: 390,
    height: 844,
    label: '390×844',
    device: 'iPhone 14/15 Pi Browser',
    safeAreaTop: 47,
    safeAreaBottom: 34,
  },
  {
    id: '375x812',
    width: 375,
    height: 812,
    label: '375×812',
    device: 'iPhone SE/Mini Pi Browser',
    safeAreaTop: 44,
    safeAreaBottom: 34,
  },
];

export function getFramePreset(id: PiBrowserFrameId): PiBrowserFramePreset {
  return PI_BROWSER_FRAME_PRESETS.find((p) => p.id === id) ?? PI_BROWSER_FRAME_PRESETS[0];
}

/** Scale factor so a device frame of `width` fits inside `available` px. */
export function frameScale(width: number, available: number): number {
  if (!Number.isFinite(available) || available <= 0) return 1;
  return Math.min(1, available / width);
}

export interface FrameMetrics {
  scrollWidth: number;
  clientWidth: number;
  smallTapTargets: string[];
  tinyTextCount: number;
}

export interface FrameCallout {
  id: 'overflow' | 'tap-targets' | 'tiny-text';
  status: 'pass' | 'warn';
  message: string;
}

export function frameCallouts(metrics: FrameMetrics | null, preset: PiBrowserFramePreset): FrameCallout[] {
  if (!metrics) return [];
  const out: FrameCallout[] = [];
  const overflow = metrics.scrollWidth > metrics.clientWidth;
  out.push({
    id: 'overflow',
    status: overflow ? 'warn' : 'pass',
    message: overflow
      ? `Horizontal overflow: content is ${metrics.scrollWidth}px wide inside a ${metrics.clientWidth}px ${preset.label} viewport.`
      : `No horizontal overflow at ${preset.label}.`,
  });
  const small = metrics.smallTapTargets.length;
  out.push({
    id: 'tap-targets',
    status: small > 0 ? 'warn' : 'pass',
    message:
      small > 0
        ? `${small} tap target${small === 1 ? '' : 's'} smaller than 44×44px: ${metrics.smallTapTargets.slice(0, 3).join(', ')}${small > 3 ? ', …' : ''}`
        : 'All visible tap targets are at least 44×44px.',
  });
  out.push({
    id: 'tiny-text',
    status: metrics.tinyTextCount > 0 ? 'warn' : 'pass',
    message:
      metrics.tinyTextCount > 0
        ? `${metrics.tinyTextCount} text element${metrics.tinyTextCount === 1 ? '' : 's'} under 12px.`
        : 'All text is at least 12px.',
  });
  return out;
}

/** Cherri's built-in sample template rendered when no bundle is chosen. */
export const SAMPLE_PI_APP_TEMPLATE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Sample Pi app</title>
<style>
  body { margin: 0; font-family: system-ui, sans-serif; background: #0F1117; color: #F5F7FA; }
  header { padding: 20px 16px 8px; }
  h1 { font-size: 22px; margin: 0 0 6px; }
  p { font-size: 14px; line-height: 1.5; color: #A7B0C0; margin: 0; }
  main { padding: 12px 16px 32px; display: grid; gap: 12px; }
  .card { border: 1px solid rgba(255,255,255,.08); border-radius: 16px; padding: 16px; background: #161A23; }
  button { width: 100%; min-height: 48px; border: 0; border-radius: 12px; background: #0FB5AE; color: #0F1117; font-size: 15px; font-weight: 600; }
</style>
</head>
<body>
  <header>
    <h1>Sample Pi app</h1>
    <p>Preview how your hosted app fits inside Pi Browser on a phone.</p>
  </header>
  <main>
    <div class="card"><p>PiNet-ready layout with comfortable spacing and readable text.</p></div>
    <button type="button">Continue with Pi</button>
  </main>
</body>
</html>`;

/**
 * Measure a same-origin preview document for horizontal overflow, tap targets
 * smaller than 44×44px, and text under 12px.
 */
export function measurePreviewDocument(doc: Document): FrameMetrics {
  const d = doc.documentElement;
  const view = doc.defaultView;
  const smallTapTargets: string[] = [];
  const interactive =
    'a[href],button,input:not([type="hidden"]),select,textarea,[role="button"],[tabindex]:not([tabindex="-1"])';
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>(interactive))) {
    const r = el.getBoundingClientRect();
    const cs = view?.getComputedStyle(el);
    if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (r.width <= 1 && r.height <= 1) continue;
    const wrapper = el.closest('a,button');
    if (wrapper && wrapper !== el) continue;
    if (r.width < 44 || r.height < 44) {
      const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
      smallTapTargets.push(el.tagName.toLowerCase() + (text ? `: ${text}` : ''));
    }
  }
  let tinyTextCount = 0;
  for (const n of Array.from(doc.body?.querySelectorAll<HTMLElement>('*') ?? [])) {
    const hasText = Array.from(n.childNodes).some((c) => c.nodeType === 3 && (c.textContent ?? '').trim());
    if (!hasText) continue;
    const r = n.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const size = parseFloat(view?.getComputedStyle(n).fontSize ?? '16');
    if (size < 12) tinyTextCount += 1;
  }
  return {
    scrollWidth: Math.max(d.scrollWidth, doc.body?.scrollWidth ?? 0),
    clientWidth: d.clientWidth,
    smallTapTargets,
    tinyTextCount,
  };
}

// ── Simulator upgrade: source-level Pi Browser fit checks ────────────────────

export interface SourceFitCheck {
  id: 'viewport' | 'viewport-fit' | 'safe-area-css' | 'leaves-pi-browser';
  status: 'pass' | 'warn';
  message: string;
}

/**
 * Static checks on the previewed HTML that DOM measurement cannot see:
 * viewport meta, viewport-fit=cover, safe-area inset usage, and links or
 * scripts that push the visitor out of Pi Browser.
 */
export function analyzePreviewSource(html: string): SourceFitCheck[] {
  const out: SourceFitCheck[] = [];
  const viewport = html.match(/<meta[^>]+name=["']viewport["'][^>]*>/i)?.[0] ?? '';
  const hasWidth = /width\s*=\s*device-width/i.test(viewport);
  out.push({
    id: 'viewport',
    status: hasWidth ? 'pass' : 'warn',
    message: hasWidth
      ? 'Viewport meta tag sets width=device-width.'
      : 'Missing <meta name="viewport" content="width=device-width">. Phones will render a zoomed-out desktop layout.',
  });
  const fitCover = /viewport-fit\s*=\s*cover/i.test(viewport);
  out.push({
    id: 'viewport-fit',
    status: fitCover ? 'pass' : 'warn',
    message: fitCover
      ? 'viewport-fit=cover lets your layout use the full screen behind the notch.'
      : 'Add viewport-fit=cover so safe-area insets work on notched phones.',
  });
  const safeArea = /env\(\s*safe-area-inset-(top|bottom|left|right)/i.test(html);
  out.push({
    id: 'safe-area-css',
    status: safeArea ? 'pass' : 'warn',
    message: safeArea
      ? 'Uses env(safe-area-inset-*) so buttons stay clear of the notch and home bar.'
      : 'No env(safe-area-inset-*) padding found. Top or bottom controls may sit under the notch or home bar.',
  });
  const blankLinks = (html.match(/<a\b[^>]*target\s*=\s*["']?_blank/gi) ?? []).length;
  const opens = (html.match(/window\.open\s*\(/g) ?? []).length;
  const leaves = blankLinks + opens;
  out.push({
    id: 'leaves-pi-browser',
    status: leaves > 0 ? 'warn' : 'pass',
    message:
      leaves > 0
        ? leaves + ' link' + (leaves === 1 ? '' : 's') + ' or window.open call' + (leaves === 1 ? '' : 's') + ' may send visitors out of Pi Browser. Keep key flows in the same tab.'
        : 'No target="_blank" links or window.open calls that leave Pi Browser.',
  });
  return out;
}

export type SimulatorCompareMode = 'single' | 'both';

/**
 * Sandbox for the live URL preview iframe.
 *
 * Cross-origin previews on the trusted *.pages.dev / *.pinet.com allowlist get
 * allow-same-origin so apps that use localStorage, sessionStorage, or cookies
 * still render. A preview on Cherri's own origin never gets allow-same-origin
 * together with allow-scripts, because that combination would let same-origin
 * content escape the sandbox and reach the Cherri page.
 */
export const LIVE_PREVIEW_SANDBOX_STRICT = 'allow-scripts allow-forms';
export const LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN = 'allow-scripts allow-forms allow-same-origin';

/** Exact workers.dev hosts allowed in the live preview. No workers.dev wildcard. */
export const LIVE_PREVIEW_WORKER_HOSTS = [
  'movebox.devwrightlabs.workers.dev',
  'scopelock.devwrightlabs.workers.dev',
] as const;

/** Cherri production plus every Pages preview deployment of cherri-hosting-app. */
export function isCherriDeploymentHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return host === 'cherri-hosting-app.pages.dev' || host.endsWith('.cherri-hosting-app.pages.dev');
}

export function livePreviewSandbox(liveUrl: string, parentOrigin: string | null | undefined): string {
  try {
    const target = new URL(liveUrl);
    if (target.protocol !== 'https:') return LIVE_PREVIEW_SANDBOX_STRICT;
    const host = target.hostname.toLowerCase();
    const trusted =
      (host.endsWith('.pages.dev') && host.length > '.pages.dev'.length) ||
      (host.endsWith('.pinet.com') && host.length > '.pinet.com'.length) ||
      (LIVE_PREVIEW_WORKER_HOSTS as readonly string[]).includes(host);
    if (!trusted) return LIVE_PREVIEW_SANDBOX_STRICT;
    // Every Cherri deployment host stays restricted, including preview
    // deployments that are a different origin from the page doing the preview.
    if (isCherriDeploymentHost(host)) return LIVE_PREVIEW_SANDBOX_STRICT;
    if (!parentOrigin) return LIVE_PREVIEW_SANDBOX_STRICT;
    const parent = new URL(parentOrigin);
    if (parent.origin === target.origin) return LIVE_PREVIEW_SANDBOX_STRICT;
    return LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN;
  } catch {
    return LIVE_PREVIEW_SANDBOX_STRICT;
  }
}
