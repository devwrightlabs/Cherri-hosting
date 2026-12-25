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
    id: 'tkt-welcome', subject: 'Welcome to the Cherri preview', status: 'AWAITING_USER',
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

async function api(req, url, env) {
  const p = url.pathname.replace(/\/+$/, '') || '/';
  const m = req.method.toUpperCase();
  const seg = p.split('/').filter(Boolean); // ['api', ...]

  if (p === '/api/health' || p === '/health' || p === '/api/healthz' || p === '/healthz')
    return json({ status: 'ok', preview: true, service: 'cherri-hosting-preview', timestamp: now() });

  // Wave 1 feature flags: preview has no flag store, so fail closed (all flags off).
  if (p === '/api/features' && (m === 'GET' || m === 'HEAD'))
    return json({ flags: {}, degraded: true, updatedAt: new Date().toISOString() });

  if (p === '/api/status')
    return json({
      preview: true,
      // Demo integrations report ready so the app UI is explorable; the preview pill states that nothing is real.
      integrations: { pi: true, pinata: true, dedicatedGateway: true, database: true, pirc2: false },
      backendProvider: { operational: null, state: 'unknown', message: 'Preview demo deployment — app backends are not provisioned here.' },
      timestamp: now(),
    });

  if (p === '/api/billing/pricing' || p === '/api/pricing' || p === '/api/plans')
    // Honest "no live Pi rate" answer; the pricing page falls back to the
    // catalog's dollar anchors and shows "Pi price updating".
    return json({ error: 'Preview demo: live Pi/USD pricing is not connected.', integration: 'pi-price', preview: true,
      catalog: [
        { key: 'FREE', label: 'Starter', usdCents: 0, storageLabel: '500 MB' },
        { key: 'BUILDER', label: 'Builder', usdCents: 3500, storageLabel: '2 GB' },
        { key: 'PRO', label: 'Pro', usdCents: 14300, storageLabel: '10 GB' },
        { key: 'TIER4', label: 'Business', usdCents: 35000, storageLabel: '50 GB' },
      ] }, p === '/api/billing/pricing' ? 503 : 200);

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
  if (p === '/api/billing/quote' && m === 'POST') return json({ error: 'Preview demo: checkout is disabled in this preview. Nothing was charged.' }, 403);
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

  // Support
  if (p === '/api/support/tickets' && m === 'GET') return json({ tickets: state.tickets });
  if (p === '/api/support/tickets' && m === 'POST') {
    const { fields } = await readBody(req);
    if (!fields.subject || !fields.body) return json({ error: 'Subject and message are required' }, 400);
    const t = { id: uid('tkt'), subject: String(fields.subject).slice(0, 120), status: 'AWAITING_OPERATOR', createdAt: now(), updatedAt: now(), closedAt: null,
      messages: [{ id: uid('m'), fromOperator: false, body: String(fields.body), createdAt: now() }] };
    state.tickets.unshift(t);
    return json({ ticket: t }, 201);
  }
  if (seg[1] === 'support' && seg[2] === 'tickets' && seg[3]) {
    const t = state.tickets.find((x) => x.id === seg[3]);
    if (!t) return json({ error: 'Ticket not found' }, 404);
    if (seg[4] === 'reply' && m === 'POST') { const { fields } = await readBody(req); t.messages.push({ id: uid('m'), fromOperator: false, body: String(fields.body || ''), createdAt: now() }); t.updatedAt = now(); return json({ ticket: t }); }
    if (seg[4] === 'close' && m === 'POST') { t.status = 'CLOSED'; t.closedAt = now(); return json({ ticket: t }); }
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
const CHERRI_CSP = "default-src 'self'; script-src 'self' https://sdk.minepi.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self' https://socialchain.app; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com; base-uri 'self'; form-action 'self'";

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
