// Cherri Hosting PREVIEW worker (cherri-hosting-preview)
// Serves the built client from static assets and answers /api/* with
// preview/demo data. No database, no Pi keys, no Pinata, no real payments.

const DEMO_TOKEN = 'cherri-preview-demo';
const now = () => new Date().toISOString();
const daysAgo = (d) => { const t = Date.now(); return new Date((t > 0 ? t : FALLBACK_NOW) - d * 86400000).toISOString(); };
const FALLBACK_NOW = Date.parse("2026-12-18T12:00:00Z");

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-cherri-preview': 'demo', ...extra },
  });

const user = {
  id: 'preview-demo-user',
  piUserId: 'preview-demo-user',
  username: 'preview_pioneer',
  tier: 'FREE',
  storageUsed: 18874368,
  storageLimit: 524288000,
  createdAt: daysAgo(21),
};

function deployment(id, projectId, cid, status, days, size) {
  return {
    id, projectId, cid,
    gateway: 'https://ipfs.io',
    liveUrl: 'https://ipfs.io/ipfs/' + cid,
    size, status,
    failureReason: null,
    entryPath: 'index.html',
    liveCheckStatus: status === 'ACTIVE' ? 'INDETERMINATE' : 'UNCHECKED',
    liveCheckDetail: status === 'ACTIVE' ? 'Preview demo: live gateway check is not run in the preview.' : null,
    liveCheckAt: status === 'ACTIVE' ? daysAgo(days) : null,
    createdAt: daysAgo(days),
    updatedAt: daysAgo(days),
  };
}

const seedProjects = () => ([
  {
    id: 'demo-portfolio', name: 'Pioneer Portfolio', description: 'Personal portfolio site (demo data)',
    userId: user.id, customDomain: null, lifecycleStatus: 'ACTIVE', deletionFailureReason: null,
    createdAt: daysAgo(14), updatedAt: daysAgo(2),
    deployments: [deployment('dep-portfolio-2', 'demo-portfolio', 'bafybeigdyrzt5previewdemo1portfolio', 'ACTIVE', 2, 7340032)],
    _count: { deployments: 2 },
  },
  {
    id: 'demo-cafe', name: 'Cherri Cafe Menu', description: 'Menu site for a neighbourhood cafe (demo data)',
    userId: user.id, customDomain: null, lifecycleStatus: 'ACTIVE', deletionFailureReason: null,
    createdAt: daysAgo(9), updatedAt: daysAgo(5),
    deployments: [deployment('dep-cafe-1', 'demo-cafe', 'bafybeigdyrzt5previewdemo2cafemenu', 'ACTIVE', 5, 11534336)],
    _count: { deployments: 1 },
  },
]);

// Per-isolate demo state (resets when the isolate recycles — fine for a preview).
const state = {
  projects: seedProjects(),
  tickets: [{
    id: 'tkt-welcome', ownerUid: 'preview-demo-user', ownerUsername: 'preview_pioneer',
    subject: 'Welcome to the Cherri preview', status: 'AWAITING_USER',
    triageStatus: 'open', priority: 'normal', adminNote: null,
    createdAt: daysAgo(1), updatedAt: daysAgo(1), closedAt: null,
    messages: [{ id: 'm1', fromOperator: true, body: 'This is a preview deployment with demo data. Try opening a ticket here — replies stay in this preview only.', createdAt: daysAgo(1) }],
  }],
  notifications: [
    { id: 'n1', type: 'DEPLOYMENT_ACTIVE', message: 'Pioneer Portfolio deployed (demo).', invoiceId: null, readAt: null, createdAt: daysAgo(2) },
    { id: 'n2', type: 'INFO', message: 'You are viewing the Cherri Hosting preview. No real Pi payments are processed.', invoiceId: null, readAt: null, createdAt: daysAgo(1) },
  ],
  stages: new Map(),
  deployments: new Map(),
};
const uid = (p) => p + '-' + Math.random().toString(36).slice(2, 10);

// ── Support & Feedback Hub state ──────────────────────────────────────────
const FEEDBACK_CATEGORIES = [
  'Feature Request',
  'Hosting & Edge',
  'Pi Payments',
  'Bug Report',
  'Templates',
];

function sanitizeText(raw, maxLen) {
  return String(raw == null ? '' : raw)
    .replace(/<[^>]*>/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function seedFeedback() {
  return [
    {
      id: 'fb-custom-pi-ssl',
      title: 'Automatic HTTPS certificates for .pi custom domains',
      category: 'Hosting & Edge',
      description: 'Issue edge TLS certificates automatically as soon as a Pioneer maps their .pi domain to a Cherri project.',
      authorUsername: 'maya_builds',
      votes: 42,
      voters: new Set(['seed-1']),
      status: 'planned',
      createdAt: daysAgo(6),
    },
    {
      id: 'fb-github-webhooks',
      title: 'Auto-deploy on GitHub push to main branch',
      category: 'Feature Request',
      description: 'Trigger a fresh Cloudflare Edge preview and production deploy whenever a linked GitHub repository receives a commit.',
      authorUsername: 'kai_edge',
      votes: 37,
      voters: new Set(['seed-2']),
      status: 'in_progress',
      createdAt: daysAgo(4),
    },
    {
      id: 'fb-pegpay-annual',
      title: 'One-tap annual Pi renewals powered by PegPay',
      category: 'Pi Payments',
      description: 'Lock in two free months with a single non-custodial Pi Wallet confirmation using live PegPay quotes.',
      authorUsername: 'pioneer_nora',
      votes: 29,
      voters: new Set(['seed-3']),
      status: 'shipped',
      createdAt: daysAgo(3),
    },
    {
      id: 'fb-vite-starter',
      title: 'Pi Browser mobile-first Vite + Tailwind starter template',
      category: 'Templates',
      description: 'Include a 390x844 phone-native starter with Pi SDK 2.0 sandbox detection and PegPay checkout pre-wired.',
      authorUsername: 'dev_sol',
      votes: 24,
      voters: new Set(['seed-4']),
      status: 'planned',
      createdAt: daysAgo(2),
    },
    {
      id: 'fb-zip-nested-root',
      title: 'Detect nested dist/ folder inside uploaded ZIP archives',
      category: 'Bug Report',
      description: 'When a ZIP wraps files inside a single top-level dist/ directory, unwrap it automatically so index.html resolves.',
      authorUsername: 'riley_pi',
      votes: 18,
      voters: new Set(['seed-5']),
      status: 'open',
      createdAt: daysAgo(1),
    },
  ];
}

state.feedback = seedFeedback();
state.feedbackSubmissions = 0;

function serializeFeedback(item, voterKey) {
  return {
    id: item.id,
    title: item.title,
    category: item.category,
    description: item.description,
    authorUsername: item.authorUsername,
    votes: item.votes,
    upvoted: voterKey ? item.voters.has(voterKey) : false,
    status: item.status,
    createdAt: item.createdAt,
  };
}

function isAdminSession(env, session) {
  if (!session || !session.uid) return false;
  const uidList = String((env && env.ADMIN_PI_UIDS) || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const nameList = String((env && env.ADMIN_PI_USERNAMES) || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  // Fail closed when no admin allowlist is configured.
  if (uidList.length === 0 && nameList.length === 0) return false;
  if (uidList.includes(session.uid)) return true;
  if (session.username && nameList.includes(String(session.username).toLowerCase())) return true;
  return false;
}

// ── Public PegPay SDK Live Pricing (Service Binding + HTTP Fallback) ─────
const PEGPAY_DEFAULT_URL = 'https://pi-gateway-app.pages.dev';
const PEGPAY_FALLBACK_RATE = 0.5;
const PEGPAY_CACHE_TTL_MS = 15 * 60 * 1000;
const PEGPAY_TIMEOUT_MS = 4500;

const CHERRI_PLAN_CATALOG = [
  { key: 'FREE', label: 'Starter', usdCents: 0, storageLabel: '500 MB' },
  { key: 'BUILDER', label: 'Builder', usdCents: 3500, storageLabel: '2 GB' },
  { key: 'PRO', label: 'Pro', usdCents: 14300, storageLabel: '10 GB' },
  { key: 'TIER4', label: 'Business', usdCents: 35000, storageLabel: '50 GB' },
];

let pegPayRateCache = null;

function parsePegPayRate(body) {
  if (!body || typeof body !== 'object') return null;
  const raw = body.piUsdRate ?? body.priceUsd ?? body.piUsd ?? (body.data && (body.data.piUsdRate ?? body.data.priceUsd));
  const rate = typeof raw === 'string' ? Number(raw) : raw;
  if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) return null;
  return rate;
}

async function fetchPegPayRate(env) {
  const hasBinding = Boolean(env && env.PEGPAY && typeof env.PEGPAY.fetch === 'function');
  const httpBase = String((env && env.PEGPAY_API_URL) || PEGPAY_DEFAULT_URL).trim().replace(/\/+$/, '');

  // 1. Prefer Cloudflare Service Binding to avoid Error 1042 same-zone fetch loops.
  if (hasBinding) {
    try {
      const res = await env.PEGPAY.fetch('https://pegpay.internal/v1/dashboard/price', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
      });
      if (res && res.ok) {
        const body = await res.json();
        const rate = parsePegPayRate(body);
        if (rate !== null) {
          const observedAt = (typeof body.observedAt === 'string' && body.observedAt) || now();
          pegPayRateCache = { rate, observedAt, cachedAt: Date.now() };
          return { rate, observedAt, source: 'pegpay-service-binding', isEstimate: false };
        }
      }
    } catch {
      // Fall through to HTTP fallback
    }
  }

  // 2. Fallback to public PegPay HTTP endpoint.
  if (httpBase) {
    try {
      const res = await fetch(httpBase + '/v1/dashboard/price', {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(PEGPAY_TIMEOUT_MS),
      });
      if (res && res.ok) {
        const body = await res.json();
        const rate = parsePegPayRate(body);
        if (rate !== null) {
          const observedAt = (typeof body.observedAt === 'string' && body.observedAt) || now();
          pegPayRateCache = { rate, observedAt, cachedAt: Date.now() };
          return { rate, observedAt, source: 'pegpay-http', isEstimate: false };
        }
      }
    } catch {
      // Fall through to 15m cache / graceful fallback
    }
  }

  // 3. Last-known-good 15m cache or graceful fallback rate.
  if (pegPayRateCache && Date.now() - pegPayRateCache.cachedAt <= PEGPAY_CACHE_TTL_MS) {
    return {
      rate: pegPayRateCache.rate,
      observedAt: pegPayRateCache.observedAt,
      source: 'fallback-cache',
      isEstimate: true,
    };
  }
  const fallbackRate = pegPayRateCache ? pegPayRateCache.rate : PEGPAY_FALLBACK_RATE;
  return {
    rate: fallbackRate,
    observedAt: now(),
    source: 'fallback-cache',
    isEstimate: true,
  };
}

function roundPi(amount) {
  return Math.round(amount * 100) / 100;
}

function buildPublicPricingPayload(rateInfo) {
  return {
    currency: 'PI',
    bufferBps: 0,
    piUsd: rateInfo.rate,
    source: rateInfo.source,
    attribution: 'Powered by PegPay',
    custody: 'non-custodial',
    observedAt: rateInfo.observedAt,
    isEstimate: rateInfo.isEstimate,
    plans: CHERRI_PLAN_CATALOG.map((plan) => ({
      key: plan.key,
      label: plan.label,
      usdCents: plan.usdCents,
      storageLabel: plan.storageLabel,
      quotedPiAmount: plan.usdCents === 0 ? 0 : roundPi((plan.usdCents / 100) / rateInfo.rate),
    })),
  };
}


async function readBody(req) {
  const ct = req.headers.get('content-type') || '';
  try {
    if (ct.includes('multipart/form-data')) {
      const fd = await req.formData();
      const fields = {}; const files = [];
      for (const [k, v] of fd.entries()) {
        if (typeof v === 'string') fields[k] = v; else files.push({ field: k, name: v.name, size: v.size });
      }
      return { fields, files };
    }
    if (ct.includes('json')) return { fields: await req.json(), files: [] };
    return { fields: {}, files: [] };
  } catch { return { fields: {}, files: [] }; }
}

function stageFromUpload(fields, files) {
  let paths = [];
  try { paths = JSON.parse(fields.filePaths || '[]'); } catch {}
  const entries = files.map((f, i) => ({ path: paths[i] || f.name, size: f.size }));
  const hasIndex = entries.some((e) => /(^|\/)index\.html?$/i.test(e.path));
  const needsBuild = entries.some((e) => /(^|\/)(package\.json|vite\.config\.[jt]s|src\/main\.[jt]sx?)$/i.test(e.path)) && !hasIndex;
  const stageId = uid('stage');
  const totalBytes = entries.reduce((a, e) => a + e.size, 0);
  const stage = {
    stageId, projectId: fields.projectId || state.projects[0]?.id,
    fileCount: entries.length, totalBytes,
  };
  state.stages.set(stageId, stage);
  if (needsBuild) {
    return { needsBuild: true, jobId: stageId, packageManager: 'npm', __build: true };
  }
  if (!hasIndex) {
    return {
      needsBuild: false, deployable: false, haltKind: 'no-entry',
      haltReason: 'Preview demo: no index.html was found in the upload. Add an index.html at the root of your site and try again.',
      overridable: false, projectType: 'unknown', entryPoint: null,
      fileCount: entries.length, totalBytes, fileTree: entries,
    };
  }
  return {
    needsBuild: false, deployable: true, stageId, projectType: 'static', rootPrefix: '',
    entryPoint: 'index.html', fileCount: entries.length, totalBytes, fileTree: entries,
    sdk: { scriptDetected: true, initDetected: true, ready: true },
    previewPath: '/preview/' + stageId + '/',
  };
}

const previewHtml = (title) => '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + title + '</title>' +
  '<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:Inter,system-ui,sans-serif;background:radial-gradient(circle at 30% 20%,#3a2412,#0f1117 60%);color:#fff}main{max-width:420px;padding:32px;text-align:center;border:1px solid rgba(232,184,75,.4);border-radius:20px;background:rgba(255,255,255,.03)}h1{font-family:"Space Grotesk",sans-serif;color:#f2c766;margin:0 0 8px}p{color:#c9c3b6;line-height:1.5}</style></head>' +
  '<body><main><h1>Cherri preview site</h1><p>' + title + '</p><p>This staged preview is simulated in the Cherri Hosting preview deployment. Nothing was pinned to IPFS.</p></main></body></html>';

// ── Pi sign-in (Pi Developer Portal / sandbox.minepi.com path) ───────────────
// The Pages preview answers /api/* itself (no Railway proxy). Sign-in verifies
// the Pi accessToken server-side with Pi Platform GET https://api.minepi.com/v2/me
// and trusts ONLY the uid/username Pi returns. Cherri then issues its own
// HMAC-signed session token, which /api/auth/me checks.
const DEFAULT_PI_API_BASE = 'https://api.minepi.com';
const PREVIEW_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function piPlatformMeUrl(env) {
  const explicit = env && typeof env.PI_PLATFORM_ME_URL === 'string' ? env.PI_PLATFORM_ME_URL.trim() : '';
  if (explicit) return explicit;
  const base = String((env && (env.PI_API_URL || env.PI_PLATFORM_API_URL)) || DEFAULT_PI_API_BASE).trim().replace(/\/+$/, '');
  if (base.endsWith('/v2/me')) return base;
  if (base.endsWith('/v2')) return base + '/me';
  return base + '/v2/me';
}

async function verifyWithPiPlatformMe(env, accessToken) {
  let res;
  try {
    res = await fetch(piPlatformMeUrl(env), {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + accessToken, Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return { error: 'Pi identity verification failed (Pi /v2/me unreachable)' };
  }
  if (res.status !== 200) return { error: 'Pi identity verification failed (Pi /v2/me HTTP ' + res.status + ')' };
  let body;
  try { body = await res.json(); } catch { return { error: 'Pi identity verification failed (Pi /v2/me returned invalid JSON)' }; }
  const uid = body && body.uid;
  const username = body && body.username;
  if (typeof uid !== 'string' || !uid.trim() || typeof username !== 'string' || !username.trim()) {
    return { error: 'Pi identity verification failed (Pi /v2/me response missing uid/username)' };
  }
  return { uid: uid.trim(), username: username.trim() };
}

// Session signing secret: JWT_SECRET when configured; otherwise a random
// per-isolate secret (sessions simply require signing in again after recycle).
let previewSessionSecret = null;
function sessionSecret(env) {
  if (env && typeof env.JWT_SECRET === 'string' && env.JWT_SECRET.trim()) return env.JWT_SECRET.trim();
  if (!previewSessionSecret) {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    previewSessionSecret = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return previewSessionSecret;
}

const b64urlEncode = (str) => btoa(Array.from(new TextEncoder().encode(str), (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
const b64urlDecode = (str) => {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

async function hmacB64url(secret, payload) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function issuePreviewSession(env, identity) {
  const body = b64urlEncode(JSON.stringify({ uid: identity.uid, username: identity.username, exp: Date.now() + PREVIEW_SESSION_TTL_MS }));
  return body + '.' + (await hmacB64url(sessionSecret(env), body));
}

async function verifyPreviewSession(env, token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  const expected = await hmacB64url(sessionSecret(env), parts[0]);
  if (!safeEqual(parts[1], expected)) return null;
  try {
    const payload = JSON.parse(b64urlDecode(parts[0]));
    if (typeof payload.uid !== 'string' || !payload.uid || typeof payload.username !== 'string' || !payload.username) return null;
    if (typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return { uid: payload.uid, username: payload.username };
  } catch {
    return null;
  }
}

function piUser(identity) {
  return {
    id: identity.uid,
    piUserId: identity.uid,
    username: identity.username,
    tier: 'FREE',
    storageUsed: 0,
    storageLimit: 524288000,
    createdAt: now(),
    isOperator: false,
  };
}

function sessionCookie(token) {
  return 'cherri_session=' + encodeURIComponent(token) + '; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=' + Math.floor(PREVIEW_SESSION_TTL_MS / 1000);
}

function readRequestSession(req) {
  const auth = req.headers.get('authorization') || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookie = req.headers.get('cookie') || '';
  for (const part of cookie.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === 'cherri_session') {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch { return part.slice(idx + 1).trim(); }
    }
  }
  return '';
}

// ── Read-only live URL readiness inspection (SSRF-safe) ─────────────────────
// Only public HTTPS *.pages.dev and *.pinet.com hosts, plus the two exact
// DevWright workers.dev hosts, may be fetched. No workers.dev wildcard.
const READINESS_INSPECT_ERROR = 'Only public *.pages.dev, *.pinet.com, and the MoveBox and ScopeLock workers.dev HTTPS URLs are allowed.';
const READINESS_EXACT_WORKERS_HOSTS = new Set([
  'movebox.devwrightlabs.workers.dev',
  'scopelock.devwrightlabs.workers.dev',
]);
const READINESS_TIMEOUT_MS = 4500;
// Inspector only needs to know whether the body is empty. Do not buffer an unbounded response.
const READINESS_MAX_BODY_BYTES = 256 * 1024;

function isReadinessRedirect(status) {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

async function readCappedInspectBody(res, limit) {
  const declared = Number(res.headers.get('content-length'));
  if (!res.body) {
    return { nonEmpty: false, truncated: Number.isFinite(declared) && declared > limit };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  let incomplete = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      const remaining = limit - total;
      if (value.byteLength > remaining) {
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        total = limit;
        truncated = true;
        try { await reader.cancel(); } catch { /* ignore */ }
        break;
      }
      chunks.push(value);
      total += value.byteLength;
      if (total >= limit) {
        // Stop at the cap. One extra read would be needed to know if more bytes exist,
        // so treat a body that fills the cap as truncated and cancel the rest.
        truncated = true;
        try { await reader.cancel(); } catch { /* ignore */ }
        break;
      }
    }
  } catch {
    // The stream failed partway (connection dropped, timeout). Whatever was read
    // is partial, so the inspection must not be reported as complete.
    incomplete = true;
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }
  if (Number.isFinite(declared) && declared > limit) truncated = true;
  let nonEmpty = truncated;
  if (!nonEmpty && total > 0) {
    const joined = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      joined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    nonEmpty = new TextDecoder().decode(joined).trim().length > 0;
  }
  return { nonEmpty, truncated, incomplete };
}

function isIpLiteralHost(host) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) return true;
  if (/^(0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  if (host.startsWith('[') || host.includes(':')) return true;
  return false;
}

/**
 * Validate a user-supplied URL for live inspection.
 * Returns { ok: true, origin } or { ok: false }.
 */
function validateReadinessInspectUrl(raw) {
  if (typeof raw !== 'string') return { ok: false };
  const input = raw.trim();
  if (!input || input.length > 2048) return { ok: false };
  if (/[\\\s]/.test(input)) return { ok: false };
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== 'https:') return { ok: false };
  if (parsed.username || parsed.password || input.includes('@')) return { ok: false };
  if (parsed.port && parsed.port !== '443') return { ok: false };
  let host = parsed.hostname.toLowerCase();
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return { ok: false };
  if (isIpLiteralHost(host)) return { ok: false };
  if (!/^[a-z0-9.-]+$/.test(host) || host.includes('..') || host.startsWith('.') || host.startsWith('-')) return { ok: false };
  const allowed = (host.endsWith('.pages.dev') && host.length > '.pages.dev'.length) ||
    (host.endsWith('.pinet.com') && host.length > '.pinet.com'.length) ||
    READINESS_EXACT_WORKERS_HOSTS.has(host);
  if (!allowed) return { ok: false };
  return { ok: true, origin: 'https://' + host };
}

async function fetchReadinessTarget(target) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), READINESS_TIMEOUT_MS);
  try {
    const res = await fetch(target, {
      method: 'GET',
      redirect: 'manual',
      signal: ctrl.signal,
      headers: { 'user-agent': 'CherriHosting-ReadinessInspector/1.0', accept: '*/*' },
    });
    const body = await readCappedInspectBody(res, READINESS_MAX_BODY_BYTES);
    return {
      ok: true,
      status: res.status,
      redirected: isReadinessRedirect(res.status),
      csp: res.headers.get('content-security-policy'),
      xFrameOptions: res.headers.get('x-frame-options'),
      xRobotsTag: res.headers.get('x-robots-tag'),
      contentType: res.headers.get('content-type'),
      nonEmpty: body.nonEmpty,
      bodyTruncated: body.truncated,
      bodyIncomplete: body.incomplete,
    };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

async function readinessInspect(req, url) {
  const m = req.method.toUpperCase();
  if (m !== 'GET' && m !== 'POST') return json({ error: 'Method not allowed.' }, 405);
  let raw = url.searchParams.get('url');
  if (m === 'POST' && !raw) {
    const { fields } = await readBody(req);
    raw = typeof fields.url === 'string' ? fields.url : null;
  }
  const verdict = validateReadinessInspectUrl(raw);
  if (!verdict.ok) return json({ error: READINESS_INSPECT_ERROR }, 400);
  const [root, key] = await Promise.all([
    fetchReadinessTarget(verdict.origin + '/'),
    fetchReadinessTarget(verdict.origin + '/validation-key.txt'),
  ]);
  if (!root.ok) {
    return json({ error: 'Could not reach that URL within 4.5 seconds. Nothing was changed — try again.' }, 502);
  }
  return json({
    url: verdict.origin + '/',
    status: root.status,
    headers: {
      csp: root.csp,
      xFrameOptions: root.xFrameOptions,
      xRobotsTag: root.xRobotsTag,
      contentType: root.contentType,
    },
    validationKey: key.ok
      ? { status: key.status, contentType: key.contentType, nonEmpty: key.nonEmpty, incomplete: Boolean(key.bodyIncomplete) }
      : { status: 0, contentType: null, nonEmpty: false },
    redirected: Boolean(root.redirected),
    bodyTruncated: Boolean(root.bodyTruncated),
    incomplete: Boolean(root.bodyIncomplete) || Boolean(key.ok && key.bodyIncomplete),
    siteIncomplete: Boolean(root.bodyIncomplete),
  });
}

async function api(req, url, env) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method.toUpperCase();
  const seg = p.split('/').filter(Boolean); // ['api', ...]

  if (p === '/api/health' || p === '/health' || p === '/api/healthz' || p === '/healthz')
    return json({ status: 'ok', preview: true, service: 'cherri-hosting-preview', timestamp: now() });

  // Wave 1 feature flags: preview has no flag store, so fail closed (all flags off).
  if (p === '/api/features' && (m === 'GET' || m === 'HEAD'))
    return json({ flags: {}, degraded: true, updatedAt: new Date().toISOString() });

  if (p === '/api/readiness/inspect') return readinessInspect(req, url);

  if (p === '/api/status')
    return json({
      preview: true,
      // Demo integrations report ready so the app UI is explorable; the preview pill states that nothing is real.
      integrations: { pi: true, pinata: true, dedicatedGateway: true, database: true, pirc2: false },
      backendProvider: { operational: null, state: 'unknown', message: 'Preview demo deployment — app backends are not provisioned here.' },
      timestamp: now(),
    });

  if (p === '/api/billing/pricing' || p === '/api/pricing' || p === '/api/plans') {
    const rateInfo = await fetchPegPayRate(env);
    return json(buildPublicPricingPayload(rateInfo), 200);
  }

  if (p === '/api/pegpay/quote' && (m === 'GET' || m === 'POST')) {
    const body = m === 'POST' ? (await readBody(req)).fields : {};
    const rawPlan = String((m === 'GET' ? url.searchParams.get('plan') : body.plan) || 'PRO').toUpperCase();
    const months = Number((m === 'GET' ? url.searchParams.get('months') : body.months) || 1) === 12 ? 12 : 1;
    const plan = CHERRI_PLAN_CATALOG.find((x) => x.key === rawPlan);
    if (!plan) return json({ error: 'Unknown plan' }, 404);
    const rateInfo = await fetchPegPayRate(env);
    const multiplier = months === 12 ? 10 : 1;
    const quotedPiAmount = plan.usdCents === 0 ? 0 : roundPi(((plan.usdCents * multiplier) / 100) / rateInfo.rate);
    return json({
      plan: plan.key,
      label: plan.label,
      months,
      quotedPiAmount,
      piUsdRate: rateInfo.rate,
      source: rateInfo.source,
      isEstimate: rateInfo.isEstimate,
      observedAt: rateInfo.observedAt,
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
  }

  if ((p === '/api/pegpay/checkout' || p === '/api/billing/checkout') && m === 'POST') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required for checkout' }, 401);
    const hasLiveKeys = Boolean(
      (env && typeof env.PI_API_KEY === 'string' && env.PI_API_KEY.trim()) ||
      (env && typeof env.PEGPAY_API_KEY === 'string' && env.PEGPAY_API_KEY.trim()),
    );
    if (!hasLiveKeys) {
      return json(
        {
          error: 'Live Pi billing rail is not configured in this environment. Nothing was charged.',
          code: 'BILLING_RAIL_UNAVAILABLE',
          attribution: 'Powered by PegPay',
          custody: 'non-custodial',
        },
        503,
      );
    }
    const { fields } = await readBody(req);
    const rawPlan = String(fields.plan || 'PRO').toUpperCase();
    const months = Number(fields.months || 1) === 12 ? 12 : 1;
    const plan = CHERRI_PLAN_CATALOG.find((x) => x.key === rawPlan && x.usdCents > 0);
    if (!plan) return json({ error: 'Valid paid plan is required' }, 400);
    const rateInfo = await fetchPegPayRate(env);
    const multiplier = months === 12 ? 10 : 1;
    const quotedPiAmount = roundPi(((plan.usdCents * multiplier) / 100) / rateInfo.rate);
    return json({
      orderId: uid('pp'),
      plan: plan.key,
      label: plan.label,
      months,
      quotedPiAmount,
      piUsdRate: rateInfo.rate,
      source: rateInfo.source,
      isEstimate: rateInfo.isEstimate,
      status: 'ready_for_pi_wallet',
      payerUid: session.uid,
      attribution: 'Powered by PegPay',
      custody: 'non-custodial',
    });
  }

  // Auth — Pi Auth only, verified with Pi Platform GET /v2/me.
  if (p === '/api/auth/signin' && m === 'POST') {
    const { fields } = await readBody(req);
    const body = fields && typeof fields === 'object' ? fields : {};
    for (const f of ['email', 'password', 'gmail', 'google', 'magicLink', 'magic_link', 'otp']) {
      if (body[f] != null && body[f] !== '') {
        return json({ error: 'Cherri Hosting accepts Pi Auth only. Email, password, Google, and magic-link sign-in are not supported.' }, 400);
      }
    }
    const accessToken =
      (typeof body.accessToken === 'string' && body.accessToken.trim()) ||
      (typeof body.piAccessToken === 'string' && body.piAccessToken.trim()) ||
      '';
    if (!accessToken) return json({ error: 'accessToken is required' }, 400);
    // Identity comes ONLY from Pi /v2/me; browser-supplied uid/username are ignored.
    const identity = await verifyWithPiPlatformMe(env, accessToken);
    if (!identity || identity.error) {
      return json({ error: 'Invalid Pi access token', detail: identity && identity.error }, 401);
    }
    const sessionToken = await issuePreviewSession(env, identity);
    return json(
      { user: piUser(identity), sessionToken, preview: true },
      200,
      { 'set-cookie': sessionCookie(sessionToken) },
    );
  }
  if (p === '/api/auth/me') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Not authenticated' }, 401);
    return json({ user: piUser(session) });
  }
  if ((p === '/api/auth/signout' || p === '/api/auth/logout') && m === 'POST') {
    return json({ ok: true }, 200, { 'set-cookie': 'cherri_session=; Path=/; HttpOnly; Secure; SameSite=None; Max-Age=0' });
  }

  // Projects
  if (p === '/api/projects' && m === 'GET') return json({ projects: state.projects });
  if (p === '/api/projects' && m === 'POST') {
    const { fields } = await readBody(req);
    const proj = { id: uid('demo'), name: String(fields.name || 'Untitled project').slice(0, 80), description: fields.description || '',
      userId: user.id, customDomain: null, lifecycleStatus: 'ACTIVE', deletionFailureReason: null, createdAt: now(), updatedAt: now(), deployments: [], _count: { deployments: 0 } };
    state.projects.unshift(proj);
    return json({ project: proj }, 201);
  }
  if (seg[1] === 'projects' && seg[2]) {
    const proj = state.projects.find((x) => x.id === seg[2]);
    if (!proj) return json({ error: 'Project not found' }, 404);
    if (seg[3] === 'export' && seg[4] === 'site' && !url.searchParams.has('format') && m === 'GET' && !(req.headers.get('accept') || '').includes('octet'))
      return json({ cid: proj.deployments[0]?.cid || '', gatewayUrls: proj.deployments[0] ? [proj.deployments[0].liveUrl] : [] });
    if (seg[3] === 'export') return json({ error: 'Preview demo: exports are not available in the preview.' }, 503);
    if (m === 'GET') return json({ project: proj });
    if (m === 'PATCH') { const { fields } = await readBody(req); Object.assign(proj, { name: fields.name ?? proj.name, description: fields.description ?? proj.description, customDomain: fields.customDomain ?? proj.customDomain, updatedAt: now() }); return json({ project: proj }); }
    if (m === 'DELETE') { state.projects = state.projects.filter((x) => x.id !== proj.id); return json({ message: 'Project deleted (preview demo).' }, 202); }
  }

  // Deployments
  if (p === '/api/deployments/build-stage' || p === '/api/deployments/stage' || p === '/api/deployments/import-github') {
    const { fields, files } = await readBody(req);
    if (p.endsWith('import-github')) {
      const stageId = uid('stage');
      state.stages.set(stageId, { stageId, projectId: fields.projectId, fileCount: 3, totalBytes: 48213 });
      return json({ needsBuild: false, deployable: true, stageId, projectType: 'static', rootPrefix: '', entryPoint: 'index.html', fileCount: 3, totalBytes: 48213,
        fileTree: [{ path: 'index.html', size: 2048 }, { path: 'style.css', size: 4096 }, { path: 'app.js', size: 42069 }],
        sdk: { scriptDetected: false, initDetected: false, ready: false }, previewPath: '/preview/' + stageId + '/' });
    }
    const r = stageFromUpload(fields, files);
    if (p === '/api/deployments/stage') { delete r.needsBuild; }
    return json(r);
  }
  if (seg[1] === 'deployments' && seg[2] === 'builds' && seg[3]) {
    const st = state.stages.get(seg[3]);
    if (!st) return json({ error: 'Build not found' }, 404);
    return json({ status: 'DONE', packageManager: 'npm', logs: 'Preview demo build\n> installing dependencies\n> building\n> collected output (simulated)\n',
      stage: { stageId: st.stageId, previewPath: '/preview/' + st.stageId + '/', entryPoint: 'index.html', projectType: 'static', fileCount: st.fileCount, totalBytes: st.totalBytes, sdk: { scriptDetected: true, initDetected: true, ready: true } } });
  }
  if (seg[1] === 'deployments' && seg[2] === 'stages' && seg[4] === 'pi-sdk' && m === 'POST')
    return json({ sdk: { scriptDetected: true, initDetected: true, ready: true }, fileCount: 3, totalBytes: 48213, alreadyPresent: false, injected: true, env: 'testnet', sandbox: true });
  if (seg[1] === 'deployments' && seg[3] === 'pin' && m === 'POST') {
    const st = state.stages.get(seg[2]) || { projectId: state.projects[0]?.id, totalBytes: 12345 };
    const id = uid('dep');
    const d = deployment(id, st.projectId, 'bafybeipreviewdemo' + id.replace(/[^a-z0-9]/g, ''), 'ACTIVE', 0, st.totalBytes || 12345);
    state.deployments.set(id, d);
    const proj = state.projects.find((x) => x.id === st.projectId);
    if (proj) { proj.deployments.unshift(d); proj._count = { deployments: proj.deployments.length }; }
    return json({ deployment: { id, status: 'ACTIVE', projectId: st.projectId } });
  }
  if (p === '/api/deployments' && m === 'POST') {
    const { fields } = await readBody(req);
    const id = uid('dep');
    const d = deployment(id, fields.projectId, 'bafybeipreviewdemo' + id.replace(/[^a-z0-9]/g, ''), 'ACTIVE', 0, 12345);
    state.deployments.set(id, d);
    return json({ deployment: { id, status: 'ACTIVE', projectId: fields.projectId } });
  }
  if (seg[1] === 'deployments' && seg[2] === 'project' && seg[3]) {
    const proj = state.projects.find((x) => x.id === seg[3]);
    return json({ deployments: proj ? proj.deployments : [] });
  }
  if (seg[1] === 'deployments' && seg[3] === 'domain-target') {
    const d = state.deployments.get(seg[2]) || state.projects.flatMap((x) => x.deployments).find((x) => x.id === seg[2]);
    const cid = d?.cid || 'bafybeipreviewdemo';
    return json({ cid, gatewayUrl: 'https://ipfs.io/ipfs/' + cid, ipfsPath: '/ipfs/' + cid, dnslink: 'dnslink=/ipfs/' + cid, served: false, indeterminate: true, gatewayStatus: null, reason: 'Preview demo: live gateway verification is not run in the preview.', checkedAt: now() });
  }
  if (seg[1] === 'deployments' && seg[3] === 'verify-live' && m === 'POST') {
    const d = state.deployments.get(seg[2]) || state.projects.flatMap((x) => x.deployments).find((x) => x.id === seg[2]);
    return json({ deployment: d || null });
  }
  if (seg[1] === 'deployments' && seg[2] && m === 'GET') {
    const d = state.deployments.get(seg[2]) || state.projects.flatMap((x) => x.deployments).find((x) => x.id === seg[2]);
    return d ? json({ deployment: d }) : json({ error: 'Deployment not found' }, 404);
  }

  // Subscriptions / billing
  if (p === '/api/subscriptions/current') return json({ subscription: null, user: { tier: user.tier, storageUsed: user.storageUsed, storageLimit: user.storageLimit } });
  if (p === '/api/subscriptions/cancel' && m === 'POST') return json({ success: true, tier: 'FREE', preview: true });
  if (p === '/api/subscriptions/pirc2/current') return json({ subscription: null });
  if (p.startsWith('/api/subscriptions/pirc2/')) return json({ error: 'Preview demo: recurring Pi subscriptions are disabled in the preview.' }, 403);
  if (p.startsWith('/api/subscriptions/payments/') || p === '/api/payments/verify')
    return json({ error: 'Preview demo: Pi payments are disabled in this preview. Nothing was charged.' }, 403);
  if (p === '/api/billing/quote' && m === 'POST') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required for checkout quotes' }, 401);
    const hasLiveKeys = Boolean(
      (env && typeof env.PI_API_KEY === 'string' && env.PI_API_KEY.trim()) ||
      (env && typeof env.PEGPAY_API_KEY === 'string' && env.PEGPAY_API_KEY.trim()),
    );
    if (!hasLiveKeys) {
      return json({ error: 'Live Pi billing rail is not configured in this environment.', code: 'BILLING_RAIL_UNAVAILABLE' }, 503);
    }
    const { fields } = await readBody(req);
    const rawPlan = String(fields.plan || 'PRO').toUpperCase();
    const plan = CHERRI_PLAN_CATALOG.find((x) => x.key === rawPlan && x.usdCents > 0);
    if (!plan) return json({ error: 'Unknown paid plan' }, 400);
    const rateInfo = await fetchPegPayRate(env);
    const quotedPi = roundPi((plan.usdCents / 100) / rateInfo.rate);
    return json({
      quote: {
        id: uid('qt'),
        plan: plan.key,
        dollarCents: plan.usdCents,
        overageCents: 0,
        piUsdRate: String(rateInfo.rate),
        quotedPiAmount: String(quotedPi),
        source: rateInfo.source,
        isEstimate: rateInfo.isEstimate,
        env: fields.env === 'mainnet' ? 'mainnet' : 'testnet',
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      },
    });
  }
  if (p === '/api/billing/refund-requests' && m === 'POST') {
    const { fields } = await readBody(req);
    const t = { id: uid('tkt'), subject: 'Refund request (preview demo)', status: 'AWAITING_OPERATOR', createdAt: now(), updatedAt: now(), closedAt: null,
      messages: [{ id: uid('m'), fromOperator: false, body: String(fields.reason || ''), createdAt: now() }] };
    state.tickets.unshift(t);
    return json({ ticket: { id: t.id, subject: t.subject, status: t.status } }, 201);
  }
  if (p === '/api/billing/catalog') return json({ plans: [
    { key: 'FREE', label: 'Starter', usdCents: 0 }, { key: 'BUILDER', label: 'Builder', usdCents: 3500 }, { key: 'PRO', label: 'Pro', usdCents: 14300 }, { key: 'TIER4', label: 'Business', usdCents: 35000 }] });

  if (p === '/api/invoices') return json({ invoices: [] });
  if (seg[1] === 'invoices') return json({ error: 'Invoice not found' }, 404);

  // Notifications
  if (p === '/api/notifications') return json({ notifications: state.notifications });
  if (p === '/api/notifications/read-all' && m === 'POST') { state.notifications.forEach((n) => { n.readAt = n.readAt || now(); }); return json({ updated: state.notifications.length }); }
  if (seg[1] === 'notifications' && seg[3] === 'read' && m === 'POST') { const n = state.notifications.find((x) => x.id === seg[2]); if (n) n.readAt = now(); return json({ ok: true }); }

  // Support & Feedback Hub
  if (p === '/api/support/health' && m === 'GET') {
    const rateInfo = await fetchPegPayRate(env);
    return json({
      edge: { status: 'operational', label: 'Cloudflare Edge', latencyMs: 18 },
      pegpay: {
        status: rateInfo.isEstimate ? 'degraded' : 'operational',
        label: 'PegPay Pricing Rail',
        source: rateInfo.source,
        isEstimate: rateInfo.isEstimate,
        attribution: 'Powered by PegPay',
      },
      piAuth: { status: 'operational', label: 'Pi Platform /v2/me' },
      checkedAt: now(),
    });
  }

  if (p === '/api/support/feedback' && m === 'GET') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    const voterKey = (session && 'pi:' + session.uid) || sanitizeText(req.headers.get('x-voter-id') || url.searchParams.get('voterId') || '', 64);
    const category = url.searchParams.get('category');
    let list = state.feedback.slice();
    if (category && category !== 'All') {
      list = list.filter((item) => item.category === category);
    }
    list.sort((a, b) => b.votes - a.votes || b.createdAt.localeCompare(a.createdAt));
    return json({
      categories: FEEDBACK_CATEGORIES,
      items: list.map((item) => serializeFeedback(item, voterKey)),
    });
  }

  if (p === '/api/support/feedback' && m === 'POST') {
    if (state.feedbackSubmissions >= 25) {
      return json({ error: 'Feedback submission limit reached for this session. Please try again shortly.' }, 429);
    }
    const { fields } = await readBody(req);
    const title = sanitizeText(fields.title, 120);
    const category = sanitizeText(fields.category, 40);
    const description = sanitizeText(fields.description, 1500);
    if (title.length < 3) return json({ error: 'Title must be at least 3 characters.' }, 400);
    if (!FEEDBACK_CATEGORIES.includes(category)) {
      return json({ error: 'Category must be one of: ' + FEEDBACK_CATEGORIES.join(', ') }, 400);
    }
    if (description.length < 10) return json({ error: 'Description must be at least 10 characters.' }, 400);
    const session = await verifyPreviewSession(env, readRequestSession(req));
    const voterKey = (session && 'pi:' + session.uid) || sanitizeText(req.headers.get('x-voter-id') || '', 64) || uid('anon');
    const item = {
      id: uid('fb'),
      title,
      category,
      description,
      authorUsername: session ? session.username : 'Pioneer Guest',
      votes: 1,
      voters: new Set([voterKey]),
      status: 'open',
      createdAt: now(),
    };
    state.feedback.unshift(item);
    state.feedbackSubmissions += 1;
    return json({ item: serializeFeedback(item, voterKey) }, 201);
  }

  if (seg[1] === 'support' && seg[2] === 'feedback' && seg[3] && seg[4] === 'upvote' && m === 'POST') {
    const item = state.feedback.find((x) => x.id === seg[3]);
    if (!item) return json({ error: 'Feedback item not found' }, 404);
    const session = await verifyPreviewSession(env, readRequestSession(req));
    const { fields } = await readBody(req);
    const voterKey =
      (session && 'pi:' + session.uid) ||
      sanitizeText(req.headers.get('x-voter-id') || fields.voterId || '', 64) ||
      'anon-voter';
    if (item.voters.has(voterKey)) {
      item.voters.delete(voterKey);
      item.votes = Math.max(0, item.votes - 1);
    } else {
      item.voters.add(voterKey);
      item.votes += 1;
    }
    return json({ item: serializeFeedback(item, voterKey) });
  }

  // Private Pi-scoped support tickets (401 unauthenticated; strict ownerUid scoping)
  if (p === '/api/support/tickets' && m === 'GET') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required to view private support tickets' }, 401);
    const mine = state.tickets.filter((t) => t.ownerUid === session.uid);
    return json({ tickets: mine });
  }
  if (p === '/api/support/tickets' && m === 'POST') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required to submit a private support ticket' }, 401);
    const { fields } = await readBody(req);
    const subject = sanitizeText(fields.subject, 120);
    const body = sanitizeText(fields.body, 4000);
    if (!subject || !body) return json({ error: 'Subject and message are required' }, 400);
    const t = {
      id: uid('tkt'),
      ownerUid: session.uid,
      ownerUsername: session.username,
      subject,
      status: 'AWAITING_OPERATOR',
      triageStatus: 'open',
      priority: 'normal',
      adminNote: null,
      createdAt: now(),
      updatedAt: now(),
      closedAt: null,
      messages: [{ id: uid('m'), fromOperator: false, body, createdAt: now() }],
    };
    state.tickets.unshift(t);
    return json({ ticket: t }, 201);
  }
  if (seg[1] === 'support' && seg[2] === 'tickets' && seg[3]) {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required' }, 401);
    const t = state.tickets.find((x) => x.id === seg[3]);
    if (!t) return json({ error: 'Ticket not found' }, 404);
    if (t.ownerUid !== session.uid) return json({ error: 'Forbidden: ticket belongs to another Pioneer' }, 403);
    if (seg[4] === 'reply' && m === 'POST') {
      const { fields } = await readBody(req);
      const body = sanitizeText(fields.body, 4000);
      if (!body) return json({ error: 'Message is required' }, 400);
      t.messages.push({ id: uid('m'), fromOperator: false, body, createdAt: now() });
      t.updatedAt = now();
      return json({ ticket: t });
    }
    if (seg[4] === 'close' && m === 'POST') {
      t.status = 'CLOSED';
      t.triageStatus = 'resolved';
      t.closedAt = now();
      return json({ ticket: t });
    }
    return json({ ticket: t });
  }

  // Fail-closed Admin Triage (401 unauthenticated, 403 non-admin or unset allowlist)
  if (p === '/api/support/admin/tickets' && m === 'GET') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required' }, 401);
    if (!isAdminSession(env, session)) return json({ error: 'Forbidden: admin triage access required' }, 403);
    return json({ tickets: state.tickets });
  }
  if (seg[1] === 'support' && seg[2] === 'admin' && seg[3] === 'tickets' && seg[4] && m === 'PATCH') {
    const session = await verifyPreviewSession(env, readRequestSession(req));
    if (!session) return json({ error: 'Pi sign-in required' }, 401);
    if (!isAdminSession(env, session)) return json({ error: 'Forbidden: admin triage access required' }, 403);
    const t = state.tickets.find((x) => x.id === seg[4]);
    if (!t) return json({ error: 'Ticket not found' }, 404);
    const { fields } = await readBody(req);
    const validStatuses = ['open', 'in_progress', 'resolved'];
    const validPriorities = ['low', 'normal', 'high', 'urgent'];
    if (fields.status != null) {
      const s = String(fields.status);
      if (!validStatuses.includes(s)) return json({ error: 'Invalid status' }, 400);
      t.triageStatus = s;
      t.status = s === 'resolved' ? 'CLOSED' : s === 'in_progress' ? 'AWAITING_USER' : 'AWAITING_OPERATOR';
      if (s === 'resolved' && !t.closedAt) t.closedAt = now();
    }
    if (fields.priority != null) {
      const pr = String(fields.priority);
      if (!validPriorities.includes(pr)) return json({ error: 'Invalid priority' }, 400);
      t.priority = pr;
    }
    if (fields.adminNote != null) {
      t.adminNote = sanitizeText(fields.adminNote, 1000);
    }
    t.updatedAt = now();
    return json({ ticket: t });
  }

  // Watchdog
  if (p === '/api/watchdog/summary')
    return json({ monitoringDisabled: false, deployments: state.projects.flatMap((x) => x.deployments).filter((d) => d.status === 'ACTIVE').map((d) => ({
      deploymentId: d.id, projectId: d.projectId, projectName: state.projects.find((x) => x.id === d.projectId)?.name || '', url: d.liveUrl,
      status: 'unknown', lastCheckedAt: null, responseTimeMs: null, httpCode: null, uptimePercent24h: 0, hasOpenIncident: false, openIncidentSince: null })) });
  if (seg[1] === 'watchdog' && seg[3] === 'check') return json({ monitoringDisabled: false, status: 'UNKNOWN', httpCode: null, responseTimeMs: 0, checkedAt: now(), error: 'Preview demo: uptime checks are not run in the preview.' });
  if (seg[1] === 'watchdog' && seg[2]) return json({ deploymentId: seg[2], incidents: [], checks: [] });

  // Domains
  if (p === '/api/domains/check' && m === 'POST') { const { fields } = await readBody(req); return json({ available: false, domain: fields.domain || '', alternatives: [], preview: true }); }
  if (p.startsWith('/api/domains/')) return json({ error: 'Preview demo: domain registration is disabled in the preview.' }, 403);

  return json({ error: 'Not found (preview demo)', path: p }, 404);
}

// ── Wave 3: real HTTP status codes for SPA navigations ──────────────────
// Known client routes get index.html with 200. Unknown routes still get the
// SPA shell (so the branded "Page not found" UI renders) but with HTTP 404.
// Keep in sync with server/src/spaRoutes.ts, client/src/App.tsx, client/nginx.conf.
const SPA_EXACT_ROUTES = new Set([
  '/', '/index.html', '/pricing', '/admin/features', '/terms', '/privacy', '/refunds', '/refund',
  '/new', '/account', '/billing', '/dashboard', '/projects', '/analytics', '/starters', '/deploy',
  '/templates', '/operator/review', '/support',
]);
const SPA_PATTERN_ROUTES = [
  /^\/invites\/[^/]+$/,
  /^\/projects\/[^/]+$/,
  /^\/projects\/[^/]+\/deployments\/[^/]+$/,
  /^\/support\/[^/]+$/,
];

function normalizeSpaPath(pathname) {
  let p = pathname || '/';
  if (p.length > 1) p = p.replace(/\/+$/, '') || '/';
  return p;
}

function isKnownSpaRoute(pathname) {
  const p = normalizeSpaPath(pathname);
  return SPA_EXACT_ROUTES.has(p) || SPA_PATTERN_ROUTES.some((re) => re.test(p));
}

function looksLikeStaticFile(pathname) {
  const last = normalizeSpaPath(pathname).split('/').pop() || '';
  return last.includes('.') && normalizeSpaPath(pathname) !== '/index.html';
}

const PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=(), payment=()';
const CHERRI_CSP = "default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://socialchain.app; frame-src 'self' https://*.pages.dev https://*.pinet.com https://movebox.devwrightlabs.workers.dev https://scopelock.devwrightlabs.workers.dev; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com; base-uri 'self'; form-action 'self'";

function withPageHeaders(res, extra) {
  const out = new Response(res.body, res);
  // Wave 8: only 404/unknown routes are noindex. Valid routes must not carry
  // X-Robots-Tag at all (also strip any inherited upstream/asset value) so the
  // page-level <meta name="robots" content="index, follow"> is honoured.
  if (out.status === 404) out.headers.set('X-Robots-Tag', 'noindex, nofollow');
  else out.headers.delete('X-Robots-Tag');
  out.headers.set('Permissions-Policy', PERMISSIONS_POLICY);
  out.headers.set('X-Content-Type-Options', 'nosniff');
  // PiNet embeds the app: never send X-Frame-Options; framing is governed by CSP frame-ancestors.
  out.headers.delete('X-Frame-Options');
  if (!out.headers.get('Content-Security-Policy')) out.headers.set('Content-Security-Policy', CHERRI_CSP);
  if (extra) for (const [k, v] of Object.entries(extra)) out.headers.set(k, v);
  return out;
}

async function spaShell(req, env, status) {
  const url = new URL(req.url);
  const shellReq = new Request(new URL('/index.html', url.origin).toString(), { method: 'GET', headers: req.headers });
  const shell = await env.ASSETS.fetch(shellReq);
  const headers = new Headers(shell.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'public, max-age=0, must-revalidate');
  return withPageHeaders(new Response(req.method === 'HEAD' ? null : shell.body, { status, headers }));
}

async function serveValidationKey(req, env) {
  // Mirror /pi-app-validation.txt: same public key bytes, text/plain, nosniff.
  const url = new URL(req.url);
  let res = await env.ASSETS.fetch(new Request(new URL('/validation-key.txt', url.origin).toString()));
  if (!res.ok || (res.headers.get('content-type') || '').includes('text/html')) {
    res = await env.ASSETS.fetch(new Request(new URL('/pi-app-validation.txt', url.origin).toString()));
  }
  const body = req.method === 'HEAD' ? null : await res.text();
  return withPageHeaders(new Response(body, { status: 200 }), {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
  });
}

// ── Wave 5: SEO + manifest static files ─────────────────────────────────
// Serve these explicitly so they never fall through to the SPA shell and
// always carry the right Content-Type + nosniff.
const SEO_STATIC_TYPES = {
  '/sitemap.xml': 'application/xml; charset=utf-8',
  '/manifest.json': 'application/manifest+json; charset=utf-8',
  '/robots.txt': 'text/plain; charset=utf-8',
};

async function serveSeoStatic(req, env, pathname) {
  const url = new URL(req.url);
  const res = await env.ASSETS.fetch(new Request(new URL(pathname, url.origin).toString(), { method: 'GET' }));
  const type = res.headers.get('content-type') || '';
  if (!res.ok || type.includes('text/html')) {
    return withPageHeaders(new Response(req.method === 'HEAD' ? null : 'Not found', { status: 404 }), {
      'content-type': 'text/plain; charset=utf-8',
    });
  }
  const body = req.method === 'HEAD' ? null : await res.arrayBuffer();
  return withPageHeaders(new Response(body, { status: 200 }), {
    'content-type': SEO_STATIC_TYPES[pathname],
    'cache-control': 'public, max-age=0, must-revalidate',
  });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/') || url.pathname === '/api' || ['/health', '/healthz'].includes(url.pathname)) {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204 });
      return api(req, url, env);
    }
    if (url.pathname.startsWith('/preview/')) {
      return new Response(previewHtml('Staged upload preview'), { headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex' } });
    }
    if (url.pathname === '/validation-key.txt' && (req.method === 'GET' || req.method === 'HEAD')) {
      return serveValidationKey(req, env);
    }
    if (Object.prototype.hasOwnProperty.call(SEO_STATIC_TYPES, url.pathname) && (req.method === 'GET' || req.method === 'HEAD')) {
      return serveSeoStatic(req, env, url.pathname);
    }

    const res = await env.ASSETS.fetch(req);
    const type = res.headers.get('content-type') || '';
    const isHtml = type.includes('text/html');
    const navigable = req.method === 'GET' || req.method === 'HEAD';

    // Real static asset (JS, CSS, images, validation txt, favicon...).
    if (!isHtml || normalizeSpaPath(url.pathname) === '/index.html') {
      if (url.pathname === '/pi-app-validation.txt') {
        return withPageHeaders(res, { 'content-type': 'text/plain; charset=utf-8' });
      }
      return withPageHeaders(res);
    }

    // HTML response for a path that is not a stored .html file: SPA fallback.
    if (navigable && looksLikeStaticFile(url.pathname)) {
      // Missing asset (e.g. /favicon-missing.png) — real 404, no SPA shell.
      return withPageHeaders(new Response('Not found', { status: 404 }), { 'content-type': 'text/plain; charset=utf-8' });
    }
    if (navigable && !isKnownSpaRoute(url.pathname)) {
      return spaShell(req, env, 404);
    }
    return withPageHeaders(new Response(res.body, { status: 200, headers: res.headers }));
  },
};
