import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../index';

test('preview worker pricing route returns a flagged fallback payload', async () => {
  const res = await worker.fetch(
    new Request('https://preview.example/api/billing/pricing'),
    {
      DB: {
        prepare() {
          return {
            bind() {
              return this;
            },
            all: async () => ({ results: [] }),
            first: async () => null,
            run: async () => undefined,
          };
        },
      },
      DEFAULT_HOSTING_ENGINE: 'cloudflare',
    } as never,
  );
  assert.equal(res.status, 200);
  const json = (await res.json()) as Record<string, unknown>;
  assert.equal(json.isEstimate, true);
  assert.ok(json.source === 'preview' || json.source === 'fallback');
  const plans = json.plans as Array<{ key: string; quotedPiAmount: number }>;
  assert.equal(plans.length, 3);
  assert.ok(plans.every((p) => p.quotedPiAmount > 0));
});
