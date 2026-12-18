/**
 * Customer-facing prices are the dollar catalog. Homepage, /pricing, README,
 * and docs must not advertise a second Pro price (44 π) or the old Premium
 * sticker (10 Pi / month).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BILLING_BUFFER_BPS,
  PLAN_CATALOG,
  PLAN_ENTITLEMENT_TIER,
  PUBLIC_PLAN_ORDER,
  digitsSum,
  formatMonthlyUsd,
} from '../utils/pricingCatalog';
import { buildRefundTicketBody, parseRefundReason } from '../services/refundRequestService';
import { SupportTicketValidationError } from '../services/supportTicketService';

const repoRoot = path.resolve(__dirname, '../../..');

test('catalog is the only sold price list', () => {
  assert.deepEqual(
    PUBLIC_PLAN_ORDER.map((key) => [PLAN_CATALOG[key].label, PLAN_CATALOG[key].usd, PLAN_CATALOG[key].storageLabel]),
    [
      ['Starter', 0, '500 MB'],
      ['Builder', 35, '2 GB'],
      ['Pro', 143, '10 GB'],
      ['Business', 350, '50 GB'],
    ],
  );
  assert.equal(PLAN_CATALOG.PRO.usdCents, 14300);
  assert.equal(PLAN_CATALOG.BUILDER.usdCents, 3500);
  assert.equal(PLAN_CATALOG.TIER4.usdCents, 35000);
  assert.equal(formatMonthlyUsd(PLAN_CATALOG.PRO.usd), '$143');
  assert.equal(formatMonthlyUsd(0), 'Free');
  for (const key of ['BUILDER', 'PRO', 'TIER4'] as const) {
    assert.equal(digitsSum(PLAN_CATALOG[key].usd), 8);
    assert.equal(PLAN_ENTITLEMENT_TIER[key], PLAN_CATALOG[key].entitlementTier);
  }
  assert.equal(PLAN_CATALOG.TIER4.entitlementTier, 'TIER3');
  assert.equal(BILLING_BUFFER_BPS, 400);
  const blob = JSON.stringify(PLAN_CATALOG);
  assert.equal(/soon/i.test(blob), false);
  assert.equal(blob.includes('44'), false);
});

test('README and docs match the catalog and do not keep old Pi sticker prices', () => {
  const readme = fs.readFileSync(path.join(repoRoot, 'README.md'), 'utf8');
  const pricingDoc = fs.readFileSync(path.join(repoRoot, 'docs/PRICING.md'), 'utf8');
  for (const text of [readme, pricingDoc]) {
    assert.match(text, /\$35\/month/);
    assert.match(text, /\$143\/month/);
    assert.match(text, /\$350\/month/);
    assert.equal(/10 Pi\s*\/\s*month/i.test(text), false);
    assert.equal(/44\s*π/.test(text), false);
    assert.equal(/44 Pi/.test(text), false);
  }
  assert.match(pricingDoc, /not current plan prices/);

  const docsDir = path.join(repoRoot, 'docs');
  for (const name of fs.readdirSync(docsDir)) {
    if (!name.endsWith('.md')) continue;
    const text = fs.readFileSync(path.join(docsDir, name), 'utf8');
    assert.equal(/10 Pi\s*\/\s*month/i.test(text), false, `${name} still lists 10 Pi / month`);
    assert.equal(/44\s*π/.test(text), false, `${name} still lists 44 π`);
  }
});

test('homepage and pricing page source read the catalog, not a fixed Pi sticker', () => {
  const landing = fs.readFileSync(path.join(repoRoot, 'client/src/pages/Landing.tsx'), 'utf8');
  const pricing = fs.readFileSync(path.join(repoRoot, 'client/src/pages/Pricing.tsx'), 'utf8');
  for (const source of [landing, pricing]) {
    assert.match(source, /@cherri\/pricing/);
    assert.equal(source.includes('TIER2_PRICE_PI'), false);
    assert.equal(/44\s*π/.test(source), false);
    assert.equal(source.includes('Soon'), false);
  }
});

test('refund request text records the reason and does not claim Pi was returned', () => {
  const body = buildRefundTicketBody({
    username: 'pioneer',
    tier: 'TIER2',
    reason: 'Charged but the plan never activated. Tx abc123.',
    subscription: {
      id: 'sub-1',
      amount: '12.5',
      currency: 'Pi',
      piTxId: 'abc123',
      status: 'active',
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
    },
  });
  assert.match(body, /Refund request/);
  assert.match(body, /pioneer/);
  assert.match(body, /abc123/);
  assert.match(body, /Charged but the plan never activated/);
  assert.equal(/refunded|has been returned/i.test(body), false);
});

test('refund reason must describe the charge', () => {
  assert.equal(parseRefundReason('  Paid twice, tx abc123.  '), 'Paid twice, tx abc123.');
  assert.throws(() => parseRefundReason('too short'), SupportTicketValidationError);
  assert.throws(() => parseRefundReason(44), SupportTicketValidationError);
  assert.throws(() => parseRefundReason('   '), SupportTicketValidationError);
});
