/**
 * Hosted Pi apps call /api/proxy and /api/pi-usage from arbitrary origins
 * (*.pinet.com, *.cherri.app, *.workers.dev, custom .pi domains). Those POSTs
 * must not fall through to the dashboard CORS allow-list and 500.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { applyCors } from '../middleware/corsPolicy';
import { centralErrorHandler } from '../middleware/errorHandler';
import { requestIdMiddleware } from '../middleware/requestId';

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

let server: http.Server;
let baseUrl: string;

before(async () => {
  const app = express();
  applyCors(app);
  app.use(requestIdMiddleware);
  app.use(express.json());
  app.post('/api/proxy/pi/:projectId/payments/approve', (_req, res) => {
    res.status(401).json({ error: 'proxy key required' });
  });
  app.post('/api/pi-usage/:projectId', (_req, res) => {
    res.status(202).json({ recorded: false });
  });
  app.get('/api/billing/pricing', (_req, res) => {
    res.json({ ok: true });
  });
  app.use(centralErrorHandler);
  const started = await listen(app);
  server = started.server;
  baseUrl = started.url;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

async function postFromHostedOrigin(path: string): Promise<{ status: number; json: unknown; allowOrigin: string | null }> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Origin: 'https://my-app.pinet.com',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ paymentId: 'pay_1' }),
  });
  const json = await res.json().catch(() => null);
  return {
    status: res.status,
    json,
    allowOrigin: res.headers.get('access-control-allow-origin'),
  };
}

test('cross-origin POST to /api/proxy from a hosted pinet origin is not rejected by dashboard CORS', async () => {
  const result = await postFromHostedOrigin('/api/proxy/pi/proj_1/payments/approve');
  assert.notEqual(result.status, 500, JSON.stringify(result.json));
  assert.equal(result.status, 401);
  assert.equal(result.allowOrigin, 'https://my-app.pinet.com');
  const message = JSON.stringify(result.json);
  assert.equal(message.includes('CORS: origin'), false);
});

test('cross-origin POST to /api/pi-usage from a hosted pinet origin is not rejected by dashboard CORS', async () => {
  const result = await postFromHostedOrigin('/api/pi-usage/proj_1');
  assert.notEqual(result.status, 500, JSON.stringify(result.json));
  assert.equal(result.status, 202);
  assert.equal(result.allowOrigin, 'https://my-app.pinet.com');
});

test('dashboard routes still reject unknown cross-origin browser calls', async () => {
  const res = await fetch(`${baseUrl}/api/billing/pricing`, {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(res.status, 500);
});
