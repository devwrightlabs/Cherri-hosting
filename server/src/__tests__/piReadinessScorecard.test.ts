/**
 * .pi Domain Readiness & Organic Usage Scorecard.
 *
 * Organic counters MUST come from recorded events only — empty traffic is 0,
 * never a fabricated visit, sign-in, or transaction.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeReadinessScorecard,
  type OrganicEvent,
  type ReadinessInput,
} from '../services/pinet/readinessScorecard';

const NOW = new Date('2026-12-19T12:00:00.000Z');

function daysAgo(n: number): Date {
  return new Date(NOW.getTime() - n * 24 * 60 * 60 * 1000);
}

function baseInput(overrides: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    now: NOW,
    customDomain: 'coffee.pi',
    privacyUrl: 'https://coffee.pi/privacy',
    termsUrl: 'https://coffee.pi/terms',
    domainVerified: true,
    smokeTestPassed: true,
    liveHttps: { status: 'live', url: 'https://gateway.example/ipfs/bafy/index.html' },
    bundle: {
      sdkV2Present: true,
      appStudioAuthActive: true,
      cspValid: true,
      hasXFrameOptions: false,
      validationKeyServed: true,
    },
    events: [],
    ...overrides,
  };
}

test('scorecard reports zero organic usage when no live traffic has been recorded', () => {
  const card = computeReadinessScorecard(baseInput({ events: [] }));
  assert.equal(card.organic.visits30d, 0);
  assert.equal(card.organic.visits365d, 0);
  assert.equal(card.organic.authSignIns30d, 0);
  assert.equal(card.organic.authSignIns365d, 0);
  assert.equal(card.organic.completedTransactions30d, 0);
  assert.equal(card.organic.completedTransactions365d, 0);
  assert.equal(card.organic.activeDays30d, 0);
  assert.equal(card.organic.activeDays365d, 0);
  assert.equal(card.organic.empty, true);
  assert.match(card.organic.emptyState, /no live traffic/i);
});

test('scorecard counts only recorded events inside the rolling windows', () => {
  const events: OrganicEvent[] = [
    { kind: 'VISIT', occurredAt: daysAgo(1) },
    { kind: 'VISIT', occurredAt: daysAgo(1) },
    { kind: 'VISIT', occurredAt: daysAgo(40) },
    { kind: 'VISIT', occurredAt: daysAgo(400) },
    { kind: 'AUTH', occurredAt: daysAgo(2) },
    { kind: 'TRANSACTION', occurredAt: daysAgo(3) },
    { kind: 'TRANSACTION', occurredAt: daysAgo(10) },
  ];
  const card = computeReadinessScorecard(baseInput({ events }));
  assert.equal(card.organic.visits30d, 2);
  assert.equal(card.organic.visits365d, 3);
  assert.equal(card.organic.authSignIns30d, 1);
  assert.equal(card.organic.completedTransactions30d, 2);
  assert.equal(card.organic.activeDays30d, 4);
  assert.equal(card.organic.activeDays365d, 5);
  assert.equal(card.organic.empty, false);
});

test('technical checks fail honestly when the Pi SDK, CSP, or validation key is missing', () => {
  const card = computeReadinessScorecard(
    baseInput({
      bundle: {
        sdkV2Present: false,
        appStudioAuthActive: false,
        cspValid: false,
        hasXFrameOptions: true,
        validationKeyServed: false,
      },
      liveHttps: { status: 'not_live', url: null },
    }),
  );
  const byId = Object.fromEntries(card.technical.map((c) => [c.id, c]));
  assert.equal(byId['pi-sdk-v2']?.passed, false);
  assert.equal(byId['app-studio-auth']?.passed, false);
  assert.equal(byId['pi-browser-csp']?.passed, false);
  assert.equal(byId['validation-key']?.passed, false);
  assert.equal(byId['https-live']?.passed, false);
  assert.ok(card.score < 100);
});

test('technical checks pass when SDK, auth, CSP, validation key, and HTTPS are all good', () => {
  const card = computeReadinessScorecard(baseInput());
  for (const check of card.technical) {
    assert.equal(check.passed, true, check.id);
  }
});

test('CSP check fails when X-Frame-Options is present even if other CSP tokens exist', () => {
  const card = computeReadinessScorecard(
    baseInput({
      bundle: {
        sdkV2Present: true,
        appStudioAuthActive: true,
        cspValid: true,
        hasXFrameOptions: true,
        validationKeyServed: true,
      },
    }),
  );
  const csp = card.technical.find((c) => c.id === 'pi-browser-csp');
  assert.equal(csp?.passed, false);
});

test('develop.pi checklist includes domain, smoke test, legal URLs, and organic milestones', () => {
  const card = computeReadinessScorecard(
    baseInput({
      domainVerified: false,
      smokeTestPassed: false,
      privacyUrl: null,
      termsUrl: null,
      events: [],
    }),
  );
  const ids = card.checklist.map((c) => c.id);
  assert.ok(ids.includes('domain-verification'));
  assert.ok(ids.includes('pi-browser-smoke-test'));
  assert.ok(ids.includes('privacy-url'));
  assert.ok(ids.includes('terms-url'));
  assert.ok(ids.includes('organic-usage-30d'));
  assert.ok(ids.includes('organic-usage-365d'));
  assert.equal(card.checklist.find((c) => c.id === 'privacy-url')?.passed, false);
  assert.equal(card.checklist.find((c) => c.id === 'organic-usage-30d')?.passed, false);
});

test('compliance score is a real percentage of passed technical + checklist items', () => {
  const empty = computeReadinessScorecard(
    baseInput({
      customDomain: null,
      privacyUrl: null,
      termsUrl: null,
      domainVerified: false,
      smokeTestPassed: false,
      liveHttps: { status: 'unknown', url: null },
      bundle: {
        sdkV2Present: false,
        appStudioAuthActive: false,
        cspValid: false,
        hasXFrameOptions: false,
        validationKeyServed: false,
      },
      events: [],
    }),
  );
  assert.equal(empty.score, 0);

  const fullEvents: OrganicEvent[] = [];
  for (let d = 0; d < 30; d++) {
    fullEvents.push({ kind: 'VISIT', occurredAt: daysAgo(d) });
  }
  const full = computeReadinessScorecard(baseInput({ events: fullEvents }));
  assert.ok(full.score > empty.score);
  assert.ok(full.score <= 100);
  assert.equal(Number.isInteger(full.score), true);
});
