/**
 * Public display pricing must stay reachable when the live Pi/USD feed is down
 * or the process is running in preview/sandbox mode.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { billingRouter } from '../routes/billing';
import { computePiOwed } from '../utils/piPricing';
import { BILLING_BUFFER_BPS, PLAN_CATALOG } from '../utils/pricingCatalog';

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function getJson(url: string): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(url);
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

let server: http.Server;
let baseUrl: string;
const priorSource = process.env.PI_PRICE_SOURCE;
const priorNodeEnv = process.env.NODE_ENV;

before(async () => {
  delete process.env.PI_PRICE_SOURCE;
  process.env.NODE_ENV = 'development';
  const app = express();
  app.use(express.json());
  app.use('/api/billing', billingRouter);
  const started = await listen(app);
  server = started.server;
  baseUrl = started.url;
});

after(async () => {
  if (priorSource === undefined) delete process.env.PI_PRICE_SOURCE;
  else process.env.PI_PRICE_SOURCE = priorSource;
  if (priorNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = priorNodeEnv;
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

test('GET /api/billing/pricing returns 200 with a flagged fallback when the live feed is unavailable', async () => {
  const { status, json } = await getJson(`${baseUrl}/api/billing/pricing`);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.isEstimate, true);
  assert.ok(
    json.source === 'fallback' || json.source === 'preview' || json.source === 'cached',
    `unexpected source: ${String(json.source)}`,
  );
  assert.equal(typeof json.piUsd, 'number');
  assert.ok((json.piUsd as number) > 0);
  const plans = json.plans as Array<{ key: string; usdCents: number; quotedPiAmount: number }>;
  assert.equal(plans.length, 3);
  const builder = plans.find((p) => p.key === 'BUILDER');
  const pro = plans.find((p) => p.key === 'PRO');
  const business = plans.find((p) => p.key === 'TIER4');
  assert.ok(builder && pro && business);
  assert.equal(builder!.usdCents, PLAN_CATALOG.BUILDER.usdCents);
  assert.equal(pro!.usdCents, PLAN_CATALOG.PRO.usdCents);
  assert.equal(business!.usdCents, PLAN_CATALOG.TIER4.usdCents);
  assert.equal(
    builder!.quotedPiAmount,
    computePiOwed({
      usdCents: PLAN_CATALOG.BUILDER.usdCents,
      piUsd: json.piUsd as number,
      bufferBps: BILLING_BUFFER_BPS,
    }),
  );
});

