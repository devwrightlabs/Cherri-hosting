/**
 * PiPeg checkout adapter: unconfigured fallback and authenticated session create.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createPiPegCheckout, isPiPegConfigured } from '../services/billing/pipegAdapter';

function listen(server: http.Server): Promise<string> {
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve(`http://127.0.0.1:${port}`);
    });
  });
}

test('PiPeg falls back to Pi Wallet when URL or key is missing', async () => {
  const priorUrl = process.env.PIPEG_API_URL;
  const priorKey = process.env.PIPEG_API_KEY;
  delete process.env.PIPEG_API_URL;
  delete process.env.PIPEG_API_KEY;
  try {
    assert.equal(isPiPegConfigured(), false);
    const result = await createPiPegCheckout({
      quoteId: 'quote-1',
      plan: 'PRO',
      amountPi: '12.5',
      env: 'testnet',
      userId: 'user-1',
    });
    assert.deepEqual(result, {
      configured: false,
      provider: 'pi-wallet',
      fallback: true,
    });
  } finally {
    if (priorUrl === undefined) delete process.env.PIPEG_API_URL;
    else process.env.PIPEG_API_URL = priorUrl;
    if (priorKey === undefined) delete process.env.PIPEG_API_KEY;
    else process.env.PIPEG_API_KEY = priorKey;
  }
});

test('PiPeg creates a checkout session when URL and key are set', async () => {
  const priorUrl = process.env.PIPEG_API_URL;
  const priorKey = process.env.PIPEG_API_KEY;
  let seenAuth = '';
  let seenBody: Record<string, unknown> | null = null;

  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk as Buffer));
    req.on('end', () => {
      seenAuth = String(req.headers.authorization ?? '');
      seenBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        id: 'pcs_123',
        checkoutUrl: 'https://checkout.pipeg.example/session/pcs_123',
        expiresAt: '2026-12-20T00:00:00.000Z',
      }));
    });
  });

  const url = await listen(server);
  process.env.PIPEG_API_URL = url;
  process.env.PIPEG_API_KEY = 'pipeg_test_key';
  try {
    assert.equal(isPiPegConfigured(), true);
    const result = await createPiPegCheckout({
      quoteId: 'quote-9',
      plan: 'BUILDER',
      amountPi: '4.2',
      env: 'mainnet',
      userId: 'user-9',
    });
    assert.equal(result.configured, true);
    if (result.configured) {
      assert.equal(result.provider, 'pipeg');
      assert.equal(result.checkoutId, 'pcs_123');
      assert.equal(result.checkoutUrl, 'https://checkout.pipeg.example/session/pcs_123');
    }
    assert.equal(seenAuth, 'Bearer pipeg_test_key');
    const body = seenBody as Record<string, unknown> | null;
    assert.equal(body?.quoteId, 'quote-9');
    assert.equal(body?.amountPi, '4.2');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (priorUrl === undefined) delete process.env.PIPEG_API_URL;
    else process.env.PIPEG_API_URL = priorUrl;
    if (priorKey === undefined) delete process.env.PIPEG_API_KEY;
    else process.env.PIPEG_API_KEY = priorKey;
  }
});
