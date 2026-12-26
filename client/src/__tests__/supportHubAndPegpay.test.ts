import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const clientRoot = path.join(__dirname, '..', '..');
const repoRoot = path.join(clientRoot, '..');
const workerUrl = pathToFileURL(path.join(repoRoot, 'pages', '_worker.js')).href;

function readRel(base: string, rel: string): string {
  return fs.readFileSync(path.join(base, rel), 'utf8');
}

async function loadWorker() {
  const mod = await import(workerUrl + '?t=' + Math.random().toString(36).slice(2));
  return mod.default as { fetch: (req: Request, env: Record<string, unknown>) => Promise<Response> };
}

async function signInAs(
  worker: { fetch: (req: Request, env: Record<string, unknown>) => Promise<Response> },
  env: Record<string, unknown>,
  uid: string,
  username: string,
): Promise<string> {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const u = String(input);
    if (u.includes('/v2/me')) {
      return new Response(JSON.stringify({ uid, username }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error('Unexpected fetch in signInAs: ' + u);
  }) as typeof fetch;

  try {
    const res = await worker.fetch(
      new Request('https://cherri-hosting-app.pages.dev/api/auth/signin', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ accessToken: 'tok-' + uid }),
      }),
      env,
    );
    assert.equal(res.status, 200);
    const data = (await res.json()) as { sessionToken: string };
    assert.ok(data.sessionToken);
    return data.sessionToken;
  } finally {
    globalThis.fetch = origFetch;
  }
}

test('Support Hub: public feedback board lists, filters, creates (sanitized), and toggles upvote', async () => {
  const worker = await loadWorker();
  const env = { JWT_SECRET: 'test-secret-support' };

  const listRes = await worker.fetch(new Request('https://cherri.test/api/support/feedback'), env);
  assert.equal(listRes.status, 200);
  const listData = (await listRes.json()) as { categories: string[]; items: Array<{ id: string; category: string; votes: number; upvoted: boolean }> };
  assert.equal(listData.categories.length, 5);
  assert.ok(listData.items.length >= 5);

  const filtRes = await worker.fetch(new Request('https://cherri.test/api/support/feedback?category=Pi%20Payments'), env);
  const filtData = (await filtRes.json()) as { items: Array<{ category: string }> };
  assert.ok(filtData.items.length >= 1);
  assert.ok(filtData.items.every((i) => i.category === 'Pi Payments'));

  const badRes = await worker.fetch(
    new Request('https://cherri.test/api/support/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'No', category: 'Invalid', description: 'short' }),
    }),
    env,
  );
  assert.equal(badRes.status, 400);

  const createRes = await worker.fetch(
    new Request('https://cherri.test/api/support/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-voter-id': 'voter-a' },
      body: JSON.stringify({
        title: '<b>Edge</b> Brotli compression',
        category: 'Hosting & Edge',
        description: 'Enable <script>alert(1)</script> automatic Brotli compression for static assets.',
      }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()) as { item: { id: string; title: string; description: string; votes: number; upvoted: boolean } };
  assert.equal(created.item.title, 'Edge Brotli compression');
  assert.equal(created.item.description.includes('<script>'), false);
  assert.equal(created.item.votes, 1);
  assert.equal(created.item.upvoted, true);

  // Toggle upvote off then on
  const offRes = await worker.fetch(
    new Request('https://cherri.test/api/support/feedback/' + created.item.id + '/upvote', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-voter-id': 'voter-a' },
      body: JSON.stringify({}),
    }),
    env,
  );
  const offData = (await offRes.json()) as { item: { votes: number; upvoted: boolean } };
  assert.equal(offData.item.votes, 0);
  assert.equal(offData.item.upvoted, false);

  const onRes = await worker.fetch(
    new Request('https://cherri.test/api/support/feedback/' + created.item.id + '/upvote', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-voter-id': 'voter-b' },
      body: JSON.stringify({}),
    }),
    env,
  );
  const onData = (await onRes.json()) as { item: { votes: number; upvoted: boolean } };
  assert.equal(onData.item.votes, 1);
  assert.equal(onData.item.upvoted, true);
});

test('Support Hub: private tickets require Pi auth (401) and enforce strict Pi UID scoping (403)', async () => {
  const worker = await loadWorker();
  const env = { JWT_SECRET: 'test-secret-tickets' };

  const unauthList = await worker.fetch(new Request('https://cherri.test/api/support/tickets'), env);
  assert.equal(unauthList.status, 401);

  const unauthCreate = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subject: 'Help', body: 'Need assistance' }),
    }),
    env,
  );
  assert.equal(unauthCreate.status, 401);

  const aliceToken = await signInAs(worker, env, 'pi-alice', 'alice_pi');
  const bobToken = await signInAs(worker, env, 'pi-bob', 'bob_pi');

  const createRes = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + aliceToken },
      body: JSON.stringify({ subject: 'Alice deploy issue', body: 'Custom domain pending' }),
    }),
    env,
  );
  assert.equal(createRes.status, 201);
  const { ticket: aliceTicket } = (await createRes.json()) as { ticket: { id: string } };

  const aliceList = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets', {
      headers: { authorization: 'Bearer ' + aliceToken },
    }),
    env,
  );
  const aliceData = (await aliceList.json()) as { tickets: Array<{ id: string }> };
  assert.equal(aliceData.tickets.length, 1);
  assert.equal(aliceData.tickets[0].id, aliceTicket.id);

  // Bob cannot see Alice's ticket in list or by direct ID
  const bobList = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets', {
      headers: { authorization: 'Bearer ' + bobToken },
    }),
    env,
  );
  const bobData = (await bobList.json()) as { tickets: Array<{ id: string }> };
  assert.equal(bobData.tickets.length, 0);

  const bobDirect = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets/' + aliceTicket.id, {
      headers: { authorization: 'Bearer ' + bobToken },
    }),
    env,
  );
  assert.equal(bobDirect.status, 403);
});

test('Support Hub: admin triage fails closed (401 unauth, 403 unset allowlist or non-admin, 200 allowlisted)', async () => {
  const worker = await loadWorker();
  const baseEnv = { JWT_SECRET: 'test-secret-admin' };

  // 401 unauthenticated
  const unauthAdmin = await worker.fetch(new Request('https://cherri.test/api/support/admin/tickets'), baseEnv);
  assert.equal(unauthAdmin.status, 401);

  const aliceToken = await signInAs(worker, baseEnv, 'pi-alice', 'alice_pi');
  const adminToken = await signInAs(worker, baseEnv, 'pi-admin-1', 'brenden_admin');

  // 403 when ADMIN_PI_UIDS / ADMIN_PI_USERNAMES are unset (strict fail-closed)
  const unsetEnvRes = await worker.fetch(
    new Request('https://cherri.test/api/support/admin/tickets', {
      headers: { authorization: 'Bearer ' + adminToken },
    }),
    baseEnv,
  );
  assert.equal(unsetEnvRes.status, 403);

  const adminEnv = { JWT_SECRET: 'test-secret-admin', ADMIN_PI_UIDS: 'pi-admin-1' };

  // 403 for non-admin Pioneer even when allowlist is set
  const nonAdminRes = await worker.fetch(
    new Request('https://cherri.test/api/support/admin/tickets', {
      headers: { authorization: 'Bearer ' + aliceToken },
    }),
    adminEnv,
  );
  assert.equal(nonAdminRes.status, 403);

  // Create a ticket as Alice, then triage as allowlisted Admin
  const cRes = await worker.fetch(
    new Request('https://cherri.test/api/support/tickets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + aliceToken },
      body: JSON.stringify({ subject: 'Need help', body: 'Edge preview question' }),
    }),
    adminEnv,
  );
  const { ticket } = (await cRes.json()) as { ticket: { id: string } };

  const adminList = await worker.fetch(
    new Request('https://cherri.test/api/support/admin/tickets', {
      headers: { authorization: 'Bearer ' + adminToken },
    }),
    adminEnv,
  );
  assert.equal(adminList.status, 200);

  const patchRes = await worker.fetch(
    new Request('https://cherri.test/api/support/admin/tickets/' + ticket.id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adminToken },
      body: JSON.stringify({ status: 'in_progress', priority: 'high', adminNote: 'Investigating <b>now</b>' }),
    }),
    adminEnv,
  );
  assert.equal(patchRes.status, 200);
  const patched = (await patchRes.json()) as { ticket: { triageStatus: string; priority: string; adminNote: string } };
  assert.equal(patched.ticket.triageStatus, 'in_progress');
  assert.equal(patched.ticket.priority, 'high');
  assert.equal(patched.ticket.adminNote, 'Investigating now');
});

test('PegPay SDK: prefers env.PEGPAY Service Binding, falls back to HTTP, and caches 15m on outage', async () => {
  const worker = await loadWorker();
  let bindingCalls = 0;

  const bindingEnv = {
    PEGPAY: {
      fetch: async (url: string) => {
        bindingCalls += 1;
        assert.equal(url, 'https://pegpay.internal/v1/dashboard/price');
        return new Response(JSON.stringify({ piUsdRate: 2.0, observedAt: '2026-12-25T20:00:00Z' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    },
  };

  const r1 = await worker.fetch(new Request('https://cherri.test/api/billing/pricing'), bindingEnv);
  assert.equal(r1.status, 200);
  const d1 = (await r1.json()) as {
    source: string;
    isEstimate: boolean;
    attribution: string;
    piUsd: number;
    plans: Array<{ key: string; quotedPiAmount: number }>;
  };
  assert.equal(bindingCalls, 1);
  assert.equal(d1.source, 'pegpay-service-binding');
  assert.equal(d1.isEstimate, false);
  assert.equal(d1.attribution, 'Powered by PegPay');
  assert.equal(d1.piUsd, 2.0);
  const builder = d1.plans.find((p) => p.key === 'BUILDER');
  assert.equal(builder?.quotedPiAmount, 17.5); // $35 / $2.00 = 17.5 Pi

  // Now simulate both Service Binding and HTTP failure -> falls back to 15m last-known-good cache (rate 2.0)
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('upstream down');
  }) as typeof fetch;
  try {
    const r2 = await worker.fetch(new Request('https://cherri.test/api/billing/pricing'), {
      PEGPAY_API_URL: 'https://pegpay-down.invalid',
    });
    assert.equal(r2.status, 200);
    const d2 = (await r2.json()) as { source: string; isEstimate: boolean; piUsd: number };
    assert.equal(d2.source, 'fallback-cache');
    assert.equal(d2.isEstimate, true);
    assert.equal(d2.piUsd, 2.0);
  } finally {
    globalThis.fetch = origFetch;
  }

  // Test HTTP fallback when Service Binding is absent
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    assert.equal(String(input), 'https://pi-gateway-app.pages.dev/v1/dashboard/price');
    return new Response(JSON.stringify({ priceUsd: 1.25 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const r3 = await worker.fetch(new Request('https://cherri.test/api/pegpay/quote?plan=BUILDER&months=12'), {});
    assert.equal(r3.status, 200);
    const d3 = (await r3.json()) as { source: string; quotedPiAmount: number; attribution: string };
    assert.equal(d3.source, 'pegpay-http');
    assert.equal(d3.quotedPiAmount, 280); // ($35 * 10) / 1.25 = 280 Pi
    assert.equal(d3.attribution, 'Powered by PegPay');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('PegPay checkout: requires Pi auth (401) and fails closed (503 BILLING_RAIL_UNAVAILABLE) when keys unset', async () => {
  const worker = await loadWorker();
  const env = { JWT_SECRET: 'test-secret-checkout' };

  const unauth = await worker.fetch(
    new Request('https://cherri.test/api/pegpay/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ plan: 'PRO', months: 1 }),
    }),
    env,
  );
  assert.equal(unauth.status, 401);

  const tok = await signInAs(worker, env, 'pi-buyer', 'buyer_pi');
  const noKeys = await worker.fetch(
    new Request('https://cherri.test/api/pegpay/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok },
      body: JSON.stringify({ plan: 'PRO', months: 1 }),
    }),
    env,
  );
  assert.equal(noKeys.status, 503);
  const noKeysBody = (await noKeys.json()) as { code: string };
  assert.equal(noKeysBody.code, 'BILLING_RAIL_UNAVAILABLE');

  const withKey = await worker.fetch(
    new Request('https://cherri.test/api/pegpay/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok },
      body: JSON.stringify({ plan: 'PRO', months: 1 }),
    }),
    {
      ...env,
      PEGPAY_API_KEY: 'live-key-present',
      PEGPAY: {
        fetch: async () => new Response(JSON.stringify({ piUsdRate: 1.0 }), { status: 200 }),
      },
    },
  );
  assert.equal(withKey.status, 200);
  const okBody = (await withKey.json()) as { status: string; custody: string; attribution: string; quotedPiAmount: number };
  assert.equal(okBody.status, 'ready_for_pi_wallet');
  assert.equal(okBody.custody, 'non-custodial');
  assert.equal(okBody.attribution, 'Powered by PegPay');
  assert.equal(okBody.quotedPiAmount, 143);
});

test('UI & config invariants: zero $ signs on Pricing/Landing/Estimator, Powered by PegPay attribution, wrangler Service Binding', () => {
  const pricing = readRel(clientRoot, 'src/pages/Pricing.tsx');
  const landing = readRel(clientRoot, 'src/pages/Landing.tsx');
  const estimator = readRel(clientRoot, 'src/components/pricing/PiPlanEstimator.tsx');
  const sheet = readRel(clientRoot, 'src/components/billing/PaymentConfirmSheet.tsx');
  const wrangler = readRel(repoRoot, 'wrangler.jsonc');

  // No literal $ currency price formatting in Pricing, Landing, or Estimator
  assert.equal(/\$\{usd|pegged to \$|\$\{tier\.usd\}/.test(pricing), false);
  assert.equal(/\$\{usd|pegged to \$|\$\{tier\.usd\}/.test(landing), false);
  assert.equal(/\$\d/.test(estimator), false);

  // Subtle Powered by PegPay attribution present
  assert.ok(pricing.includes('Powered by PegPay'));
  assert.ok(landing.includes('Powered by PegPay'));
  assert.ok(estimator.includes('Powered by PegPay'));
  assert.ok(sheet.includes('Powered by PegPay'));

  // Support nav linked cleanly
  assert.ok(landing.includes('to="/support"'));
  assert.ok(pricing.includes('to="/support"'));

  // Wrangler Service Binding & PEGPAY_API_URL configured
  assert.ok(wrangler.includes('"binding": "PEGPAY"'));
  assert.ok(wrangler.includes('"service": "pi-gateway"'));
  assert.ok(wrangler.includes('https://pi-gateway-app.pages.dev'));
});
