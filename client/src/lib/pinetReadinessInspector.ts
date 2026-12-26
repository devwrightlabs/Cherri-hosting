/**
 * 1-Click Pi Browser & PiNet Readiness Inspector (Cherri Hosting P1).
 *
 * Pure client-side checker. Accepts pasted response headers, a pasted
 * `_headers` file, a pasted `pages/_worker.js`, and/or a selected bundle
 * (paths + readable text contents) and scores six PiNet readiness rules:
 *
 *   1. CSP frame-ancestors allows 'self' + https://*.pinet.com + https://*.minepi.com
 *      + https://sandbox.minepi.com
 *   2. No blocking X-Frame-Options header
 *   3. No 'unsafe-inline' in script-src
 *   4. /validation-key.txt present (served 200 text/plain)
 *   5. sandbox.minepi.com Pi.init detection (Pi.init({ ..., sandbox: true }))
 *   6. X-Robots-Tag only on 404 responses, never on 200
 *
 * Returns a pass/warn/fail scorecard plus 1-click copyable `_headers` and
 * `pages/_worker.js` fix snippets tailored to the detected gaps.
 *
 * Zero backend calls, zero DB migrations.
 */

export type ReadinessStatus = 'pass' | 'warn' | 'fail';

export type ReadinessCheckId =
  | 'csp-frame-ancestors'
  | 'x-frame-options'
  | 'script-src-unsafe-inline'
  | 'validation-key'
  | 'sandbox-pi-init'
  | 'x-robots-tag';

export interface ReadinessCheck {
  id: ReadinessCheckId;
  label: string;
  status: ReadinessStatus;
  detail: string;
}

export interface BundleFileInput {
  path: string;
  /** Text content when the file is readable text (html/js/txt/_headers/_worker.js). */
  content?: string;
}

export interface ReadinessInspectorInput {
  /** Pasted raw response headers, `_headers` file, or worker source. */
  pastedText?: string;
  files?: BundleFileInput[];
}

export interface ReadinessReport {
  checks: ReadinessCheck[];
  counts: Record<ReadinessStatus, number>;
  score: number;
  overall: ReadinessStatus;
  verdict: string;
  headersSnippet: string;
  workerSnippet: string;
  gaps: ReadinessCheckId[];
  inspectedSources: string[];
}

export const PINET_FRAME_ANCESTORS = [
  "'self'",
  'https://*.pinet.com',
  'https://*.minepi.com',
  'https://sandbox.minepi.com',
] as const;

export const PINET_CSP =
  "default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://socialchain.app; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com; base-uri 'self'; form-action 'self'";

interface Collected {
  csp: string | null;
  cspFromMeta: boolean;
  xFrameOptions: string | null;
  robotsOk: string | null;
  robotsNotFound: string | null;
  robotsUnscoped: string | null;
  robotsConditional404: boolean;
  stripsXFrameOptions: boolean;
  validationKeyFile: boolean;
  validationKeyServedTextPlain: boolean;
  hasReadableBundle: boolean;
  sourceText: string;
  sources: string[];
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function stripBundleRoot(paths: string[]): (p: string) => string {
  // Folder pickers prefix every path with the chosen folder name.
  if (paths.length === 0) return (p) => p;
  const first = paths[0].split('/')[0];
  const allShare =
    paths.every((p) => p.startsWith(first + '/')) &&
    !paths.some((p) => p.toLowerCase() === 'index.html');
  return allShare ? (p) => p.slice(first.length + 1) : (p) => p;
}

/** Extract a CSP value from headers text, _headers, worker source, or a <meta> tag. */
function findCsp(text: string): { value: string; meta: boolean } | null {
  const header = text.match(/content-security-policy\s*["']?\s*[:=]\s*["'`]?([^\n\r]+)/i);
  if (header) return { value: header[1].trim().replace(/["`,]+$/, '').replace(/;$/, ''), meta: false };
  const meta = text.match(
    /<meta[^>]+http-equiv=["']content-security-policy["'][^>]*content=(["'])(.*?)\1/i,
  ) || text.match(
    /<meta[^>]+content=(["'])(.*?)\1[^>]*http-equiv=["']content-security-policy["']/i,
  );
  if (meta) return { value: meta[2].trim(), meta: true };
  // Bare CSP string pasted on its own.
  if (/frame-ancestors|script-src|default-src/i.test(text) && !/<html/i.test(text)) {
    const line = text
      .split(/\r?\n/)
      .find((l) => /frame-ancestors|script-src|default-src/i.test(l));
    if (line) return { value: line.trim().replace(/^["'`]/, '').replace(/["`,;]+$/, ''), meta: false };
  }
  return null;
}

function directive(csp: string, name: string): string[] | null {
  for (const part of csp.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length > 0 && tokens[0].toLowerCase() === name) return tokens.slice(1);
  }
  return null;
}

function collect(input: ReadinessInspectorInput): Collected {
  const out: Collected = {
    csp: null,
    cspFromMeta: false,
    xFrameOptions: null,
    robotsOk: null,
    robotsNotFound: null,
    robotsUnscoped: null,
    robotsConditional404: false,
    stripsXFrameOptions: false,
    validationKeyFile: false,
    validationKeyServedTextPlain: false,
    hasReadableBundle: false,
    sourceText: '',
    sources: [],
  };

  const texts: { label: string; text: string; isHeadersFile: boolean }[] = [];
  const pasted = (input.pastedText ?? '').trim();
  if (pasted) {
    texts.push({ label: 'pasted headers / config', text: pasted, isHeadersFile: /^\s*\/\*/m.test(pasted) });
    out.sources.push('pasted headers / config');
  }

  const files = (input.files ?? []).map((f) => ({ ...f, path: normalizePath(f.path) }));
  if (files.length > 0) {
    const strip = stripBundleRoot(files.map((f) => f.path));
    for (const f of files) {
      const rel = strip(f.path).toLowerCase();
      if (rel === 'validation-key.txt' || rel === 'pi-app-validation.txt') out.validationKeyFile = true;
      if (typeof f.content === 'string') {
        out.hasReadableBundle = true;
        out.sourceText += '\n' + f.content;
        if (rel === '_headers' || rel === '_worker.js' || rel === 'pages/_worker.js' || rel.endsWith('/_worker.js')) {
          texts.push({ label: rel, text: f.content, isHeadersFile: rel.endsWith('_headers') });
          out.sources.push(rel);
        } else if (/\.html?$/.test(rel)) {
          const meta = findCsp(f.content);
          if (meta && meta.meta && !out.csp) {
            out.csp = meta.value;
            out.cspFromMeta = true;
          }
          if (!out.sources.includes('bundle HTML')) out.sources.push('bundle HTML');
        }
      }
    }
    out.sources.push(`bundle (${files.length} file${files.length === 1 ? '' : 's'})`);
  }

  for (const t of texts) {
    const found = findCsp(t.text);
    if (found && (!out.csp || out.cspFromMeta)) {
      out.csp = found.value;
      out.cspFromMeta = false;
    }

    if (/headers\.delete\(\s*["']x-frame-options["']\s*\)/i.test(t.text)) out.stripsXFrameOptions = true;
    const xfo = t.text.match(/^\s*x-frame-options\s*:\s*([^\n\r]+)/im);
    if (xfo && !/^\s*[#!]/.test(xfo[0])) out.xFrameOptions = xfo[1].trim();
    // Worker that sets X-Frame-Options via headers.set('X-Frame-Options', ...)
    const xfoSet = t.text.match(/\.set\(\s*["']x-frame-options["']\s*,\s*["']([^"']+)["']/i);
    if (xfoSet) out.xFrameOptions = xfoSet[1].trim();

    if (/status\s*===?\s*404[\s\S]{0,160}x-robots-tag/i.test(t.text)) out.robotsConditional404 = true;

    if (t.isHeadersFile) {
      // Cloudflare _headers: a path line followed by indented header lines.
      let scope = '/*';
      for (const raw of t.text.split(/\r?\n/)) {
        if (!raw.trim() || raw.trim().startsWith('#')) continue;
        if (!/^\s/.test(raw)) {
          scope = raw.trim();
          continue;
        }
        const m = raw.match(/x-robots-tag\s*:\s*(.+)$/i);
        if (!m) continue;
        if (scope === '/*' || scope === '/') out.robotsOk = m[1].trim();
        else if (/404/.test(scope)) out.robotsNotFound = m[1].trim();
        else out.robotsUnscoped = m[1].trim();
      }
    } else {
      const lines = t.text.split(/\r?\n/);
      // Track the most recent HTTP status line so each pasted response block
      // (200, then 404, ...) is attributed to its own status.
      let status: number | null = null;
      for (const line of lines) {
        const sl = line.match(/HTTP\/[\d.]+\s+(\d{3})/i);
        if (sl) status = Number(sl[1]);
        const m = line.match(/x-robots-tag\s*["']?\s*[:,]\s*["']([^"']+)["']|x-robots-tag\s*:\s*([^\n\r]+)/i);
        if (!m) continue;
        const value = (m[1] ?? m[2] ?? '').trim();
        if (status === 404) out.robotsNotFound = value;
        else if (status !== null && status >= 200 && status < 300) out.robotsOk = value;
        else out.robotsUnscoped = value;
      }
      if (/\.set\(\s*["']x-robots-tag["']/i.test(t.text) && !out.robotsConditional404 && status === null) {
        out.robotsUnscoped = out.robotsUnscoped ?? 'noindex';
      }
    }

    if (/validation-key\.txt/i.test(t.text) && /text\/plain/i.test(t.text)) {
      out.validationKeyServedTextPlain = true;
    }
    out.sourceText += '\n' + t.text;
  }

  return out;
}

function checkFrameAncestors(c: Collected): ReadinessCheck {
  const id = 'csp-frame-ancestors';
  const label = "PiNet CSP frame-ancestors";
  if (!c.csp) {
    return {
      id,
      label,
      status: 'fail',
      detail:
        'No Content-Security-Policy found. Add frame-ancestors \'self\' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com so PiNet can embed your app.',
    };
  }
  const fa = directive(c.csp, 'frame-ancestors');
  if (!fa) {
    return {
      id,
      label,
      status: 'fail',
      detail: 'CSP has no frame-ancestors directive, so PiNet embedding is not explicitly allowed.',
    };
  }
  const lower = fa.map((t) => t.toLowerCase());
  if (lower.includes("'none'")) {
    return { id, label, status: 'fail', detail: "frame-ancestors 'none' blocks PiNet from embedding your app." };
  }
  const missing = PINET_FRAME_ANCESTORS.filter((need) => {
    if (lower.includes(need.toLowerCase())) return false;
    if (need === 'https://sandbox.minepi.com' && lower.includes('https://*.minepi.com')) return false;
    if (lower.includes('*') || lower.includes('https:')) return false;
    return true;
  });
  if (missing.length > 0) {
    return {
      id,
      label,
      status: 'fail',
      detail: `frame-ancestors is missing ${missing.join(', ')}.`,
    };
  }
  if (c.cspFromMeta) {
    return {
      id,
      label,
      status: 'warn',
      detail: 'frame-ancestors is set in a <meta> tag, but browsers ignore frame-ancestors in meta. Send it as an HTTP header.',
    };
  }
  return {
    id,
    label,
    status: 'pass',
    detail: "frame-ancestors allows 'self', https://*.pinet.com, https://*.minepi.com and https://sandbox.minepi.com.",
  };
}

function checkXFrameOptions(c: Collected): ReadinessCheck {
  const id = 'x-frame-options';
  const label = 'No blocking X-Frame-Options';
  if (c.xFrameOptions && !c.stripsXFrameOptions) {
    return {
      id,
      label,
      status: 'fail',
      detail: `X-Frame-Options: ${c.xFrameOptions} blocks Pi Browser / PiNet iframes. Remove it and rely on CSP frame-ancestors.`,
    };
  }
  if (c.xFrameOptions && c.stripsXFrameOptions) {
    return {
      id,
      label,
      status: 'warn',
      detail: 'X-Frame-Options is declared but your worker deletes it. Confirm the deployed response has no X-Frame-Options.',
    };
  }
  return { id, label, status: 'pass', detail: 'No X-Frame-Options header detected.' };
}

function checkUnsafeInline(c: Collected): ReadinessCheck {
  const id = 'script-src-unsafe-inline';
  const label = "No 'unsafe-inline' in script-src";
  if (!c.csp) {
    return { id, label, status: 'warn', detail: 'No CSP found, so script-src could not be checked.' };
  }
  const scriptSrc = directive(c.csp, 'script-src') ?? directive(c.csp, 'default-src');
  if (!scriptSrc) {
    return { id, label, status: 'warn', detail: 'CSP defines neither script-src nor default-src.' };
  }
  if (scriptSrc.some((t) => t.toLowerCase() === "'unsafe-inline'")) {
    return {
      id,
      label,
      status: 'fail',
      detail: "script-src allows 'unsafe-inline'. Move inline scripts into files or use a nonce/hash.",
    };
  }
  return { id, label, status: 'pass', detail: "script-src does not allow 'unsafe-inline'." };
}

function checkValidationKey(c: Collected, hasBundle: boolean): ReadinessCheck {
  const id = 'validation-key';
  const label = '/validation-key.txt present (200 text/plain)';
  if (c.validationKeyServedTextPlain) {
    return { id, label, status: 'pass', detail: 'validation-key.txt is served as text/plain.' };
  }
  if (c.validationKeyFile) {
    return {
      id,
      label,
      status: 'warn',
      detail: 'validation-key.txt is in the bundle. After deploy, confirm /validation-key.txt returns 200 with Content-Type text/plain.',
    };
  }
  if (hasBundle) {
    return {
      id,
      label,
      status: 'fail',
      detail: 'No validation-key.txt at the bundle root. Add the key from the Pi Developer Portal before deploying.',
    };
  }
  return {
    id,
    label,
    status: 'warn',
    detail: 'Select your bundle or paste a response for /validation-key.txt to check this.',
  };
}

function checkSandboxInit(c: Collected): ReadinessCheck {
  const id = 'sandbox-pi-init';
  const label = 'sandbox.minepi.com Pi.init detection';
  const text = c.sourceText;
  const hasInit = /Pi\.init\s*\(/.test(text);
  if (!hasInit) {
    if (!c.hasReadableBundle && !text.trim()) {
      return { id, label, status: 'warn', detail: 'Select your bundle (HTML/JS) to check Pi.init sandbox handling.' };
    }
    return {
      id,
      label,
      status: 'warn',
      detail: 'No Pi.init() call found. If your app uses Pi sign-in or payments, load https://sdk.minepi.com/pi-sdk.js and call Pi.init().',
    };
  }
  const sandboxAware =
    /sandbox\s*:\s*(true|isPiSandbox|isSandbox|[A-Za-z_$][\w$]*sandbox[\w$]*\(\))/i.test(text) ||
    /sandbox\.minepi\.com/i.test(text);
  if (sandboxAware) {
    return {
      id,
      label,
      status: 'pass',
      detail: 'Pi.init() is sandbox-aware (sandbox: true inside sandbox.minepi.com).',
    };
  }
  return {
    id,
    label,
    status: 'fail',
    detail: 'Pi.init() never passes sandbox: true, so sign-in fails inside the sandbox.minepi.com Developer Portal preview.',
  };
}

function checkRobots(c: Collected): ReadinessCheck {
  const id = 'x-robots-tag';
  const label = 'X-Robots-Tag only on 404, never on 200';
  if (c.robotsOk) {
    return {
      id,
      label,
      status: 'fail',
      detail: `X-Robots-Tag: ${c.robotsOk} is sent on successful (200) routes. Only 404 responses should carry it.`,
    };
  }
  if (c.robotsUnscoped && !c.robotsConditional404) {
    return {
      id,
      label,
      status: 'fail',
      detail: `X-Robots-Tag: ${c.robotsUnscoped} is set without limiting it to 404 responses.`,
    };
  }
  if (c.robotsConditional404) {
    return {
      id,
      label,
      status: 'pass',
      detail: 'X-Robots-Tag is applied only when the response status is 404.',
    };
  }
  if (c.robotsNotFound) {
    return { id, label, status: 'pass', detail: `404 responses send X-Robots-Tag: ${c.robotsNotFound}; 200 routes send none.` };
  }
  return {
    id,
    label,
    status: 'warn',
    detail: 'No X-Robots-Tag detected. Make sure unknown routes return 404 with X-Robots-Tag: noindex, nofollow.',
  };
}

export function buildHeadersSnippet(gaps: ReadinessCheckId[]): string {
  const lines: string[] = ['# _headers — Pi Browser & PiNet readiness fixes'];
  if (gaps.includes('x-robots-tag')) {
    lines.push('# X-Robots-Tag cannot be limited to 404 in _headers; use the pages/_worker.js snippet for that.');
  }
  lines.push('/*');
  if (gaps.includes('csp-frame-ancestors') || gaps.includes('script-src-unsafe-inline') || gaps.length === 0) {
    lines.push(`  Content-Security-Policy: ${PINET_CSP}`);
  }
  if (gaps.includes('x-frame-options')) {
    lines.push('  ! X-Frame-Options');
  }
  lines.push('  X-Content-Type-Options: nosniff');
  if (gaps.includes('validation-key')) {
    lines.push('', '/validation-key.txt', '  Content-Type: text/plain; charset=utf-8', '  X-Content-Type-Options: nosniff');
  }
  return lines.join('\n') + '\n';
}

export function buildWorkerSnippet(gaps: ReadinessCheckId[]): string {
  const needsCsp = gaps.includes('csp-frame-ancestors') || gaps.includes('script-src-unsafe-inline');
  return `// pages/_worker.js — Pi Browser & PiNet readiness fixes
const PINET_CSP =
  "${PINET_CSP}";

function withPiNetHeaders(res) {
  const out = new Response(res.body, res);
  // PiNet embeds apps: never send X-Frame-Options${gaps.includes('x-frame-options') ? ' (removes the blocking header)' : ''}.
  out.headers.delete('X-Frame-Options');
  // X-Robots-Tag only on 404, never on 200.
  if (out.status === 404) out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  else out.headers.delete('X-Robots-Tag');
  ${needsCsp || gaps.length === 0 ? "out.headers.set('Content-Security-Policy', PINET_CSP);" : "if (!out.headers.get('Content-Security-Policy')) out.headers.set('Content-Security-Policy', PINET_CSP);"}
  out.headers.set('X-Content-Type-Options', 'nosniff');
  return out;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
${gaps.includes('validation-key') ? `    if (url.pathname === '/validation-key.txt') {
      const key = await env.ASSETS.fetch(new Request(new URL('/validation-key.txt', url.origin).toString()));
      return withPiNetHeaders(new Response(req.method === 'HEAD' ? null : await key.text(), {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      }));
    }
` : ''}    return withPiNetHeaders(await env.ASSETS.fetch(req));
  },
};
`;
}

export const SANDBOX_PI_INIT_SNIPPET = `<script src="https://sdk.minepi.com/pi-sdk.js"></script>
<script>
  // sandbox: true ONLY inside sandbox.minepi.com (Pi Developer Portal preview).
  var inSandbox = false;
  try {
    inSandbox = document.referrer.indexOf('sandbox.minepi.com') !== -1 ||
      window.location.hostname === 'sandbox.minepi.com';
  } catch (e) {}
  Pi.init(inSandbox ? { version: '2.0', sandbox: true } : { version: '2.0' });
</script>`;

export function inspectPiNetReadiness(input: ReadinessInspectorInput): ReadinessReport {
  const c = collect(input);
  const hasBundle = (input.files ?? []).length > 0;
  const checks: ReadinessCheck[] = [
    checkFrameAncestors(c),
    checkXFrameOptions(c),
    checkUnsafeInline(c),
    checkValidationKey(c, hasBundle),
    checkSandboxInit(c),
    checkRobots(c),
  ];
  const counts: Record<ReadinessStatus, number> = { pass: 0, warn: 0, fail: 0 };
  for (const ch of checks) counts[ch.status] += 1;
  const score = Math.round(((counts.pass + counts.warn * 0.5) / checks.length) * 100);
  const overall: ReadinessStatus = counts.fail > 0 ? 'fail' : counts.warn > 0 ? 'warn' : 'pass';
  const gaps = checks.filter((ch) => ch.status !== 'pass').map((ch) => ch.id);
  const verdict =
    overall === 'pass'
      ? 'Ready for Pi Browser & PiNet'
      : overall === 'warn'
        ? 'Almost ready — review the warnings'
        : `${counts.fail} check${counts.fail === 1 ? '' : 's'} to fix before PiNet`;
  return {
    checks,
    counts,
    score,
    overall,
    verdict,
    headersSnippet: buildHeadersSnippet(gaps),
    workerSnippet: buildWorkerSnippet(gaps),
    gaps,
    inspectedSources: c.sources,
  };
}

/** Cherri's own live configuration, used as the built-in "passing" example. */
export const SAMPLE_READY_HEADERS = `HTTP/2 200
content-security-policy: ${PINET_CSP}
permissions-policy: camera=(), microphone=(), geolocation=(), payment=()
x-content-type-options: nosniff

HTTP/2 404
x-robots-tag: noindex, nofollow

GET /validation-key.txt -> 200 text/plain`;

export const SAMPLE_READY_FILES: BundleFileInput[] = [
  { path: 'index.html', content: '<!doctype html><html><head><script src="https://sdk.minepi.com/pi-sdk.js"></script><script>Pi.init({ version: "2.0", sandbox: true });</script></head><body></body></html>' },
  { path: 'validation-key.txt', content: 'example-validation-key' },
];

/** A deliberately broken example so Pioneers can see the fix snippets. */
export const SAMPLE_BROKEN_HEADERS = `HTTP/2 200
content-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline'
x-frame-options: DENY
x-robots-tag: noindex`;

export const SAMPLE_BROKEN_FILES: BundleFileInput[] = [
  { path: 'index.html', content: '<!doctype html><html><head><script>Pi.init({ version: "2.0" });</script></head><body></body></html>' },
];
