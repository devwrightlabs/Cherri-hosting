import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  normalizePlanParam,
  planSlugForKey,
  signInWithPlanLink,
  planResumePath,
} from '../lib/planIntent';
import {
  isLikelyPiBrowser,
  piBrowserOpenLink,
  OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS,
} from '../lib/piBrowserEnv';

const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('plan param accepts known paid tiers by name, key and catalog key', () => {
  assert.equal(normalizePlanParam('builder'), 'TIER1');
  assert.equal(normalizePlanParam('Builder'), 'TIER1');
  assert.equal(normalizePlanParam('tier1'), 'TIER1');
  assert.equal(normalizePlanParam('pro'), 'TIER2');
  assert.equal(normalizePlanParam('business'), 'TIER3');
  assert.equal(normalizePlanParam('tier4'), 'TIER3');
});

test('plan param rejects free, unknown, and malformed values', () => {
  for (const bad of [null, undefined, '', 'starter', 'free', 'FREE', 'enterprise', '<script>', '../../etc', 'a'.repeat(200)]) {
    assert.equal(normalizePlanParam(bad as string | null | undefined), null, String(bad));
  }
});

test('signed-out paid plan CTA carries the plan to the homepage sign-in', () => {
  assert.equal(signInWithPlanLink({ key: 'TIER1', name: 'Builder', catalogKey: 'BUILDER', usd: 35 }), '/?plan=builder');
  assert.equal(signInWithPlanLink({ key: 'TIER2', name: 'Pro', catalogKey: 'PRO', usd: 143 }), '/?plan=pro');
  assert.equal(signInWithPlanLink({ key: 'TIER3', name: 'Business', catalogKey: 'TIER4', usd: 350 }), '/?plan=business');
  assert.equal(signInWithPlanLink({ key: 'FREE', name: 'Starter', usd: 0 }), '/');
  assert.equal(planSlugForKey('TIER2'), 'pro');
  assert.equal(planResumePath('TIER1'), '/pricing?plan=builder&resume=1');
  assert.equal(planResumePath('FREE'), null);
});

test('pricing page no longer sends paid signed-out users to bare "/"', () => {
  const pricing = src('pages/Pricing.tsx');
  assert.match(pricing, /to=\{isPaid \? signInWithPlanLink\(tier\) : '\/'\}/);
  assert.doesNotMatch(pricing, /<Button to="\/"\s*\n\s*variant=\{tier\.popular/);
  // Resume opens the existing confirmation sheet via handleUpgrade, never confirmCheckout.
  const resume = pricing.slice(pricing.indexOf('Resume a paid plan'), pricing.indexOf('const handleUpgrade'));
  assert.match(resume, /void handleUpgrade\(/);
  assert.doesNotMatch(resume, /confirmCheckout|createPayment|checkout\(/);
});

test('landing stores ?plan= and resumes to /pricing after sign-in', () => {
  const landing = src('pages/Landing.tsx');
  assert.match(landing, /rememberPlanIntent\(chosen\)/);
  assert.match(landing, /planResumePath\(chosen\)/);
  assert.match(landing, /navigate\(resume, \{ replace: true \}\)/);
  assert.equal((landing.match(/Sign in with Pi/g) ?? []).length, 1);
});

test('Pi Browser detection is conservative', () => {
  assert.equal(isLikelyPiBrowser({ userAgent: 'Mozilla/5.0 Chrome/120', inIframe: false, referrer: '' }), false);
  assert.equal(isLikelyPiBrowser({ userAgent: 'Mozilla/5.0 PiBrowser/2.0', inIframe: false }), true);
  assert.equal(isLikelyPiBrowser({ userAgent: 'Chrome', inIframe: true }), true);
  assert.equal(isLikelyPiBrowser({ userAgent: 'Chrome', sandbox: true }), true);
  assert.equal(isLikelyPiBrowser({ userAgent: 'Chrome', referrer: 'https://sandbox.minepi.com/' }), true);
  assert.equal(isLikelyPiBrowser({ userAgent: 'Chrome', ancestorOrigins: ['https://app.pinet.com'] }), true);
});

test('outside-Pi-Browser timeout is within the 5-8s window', () => {
  assert.ok(OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS >= 5000 && OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS <= 8000);
});

test('Pi Browser link is the app https homepage and keeps a valid plan', () => {
  const origin = 'https://cherri-hosting-app.pages.dev';
  assert.equal(piBrowserOpenLink({ origin, search: '' }, null), origin + '/');
  assert.equal(piBrowserOpenLink({ origin, search: '?plan=builder' }, null), origin + '/?plan=builder');
  assert.equal(piBrowserOpenLink({ origin, search: '?plan=TIER2' }, null), origin + '/?plan=pro');
  assert.equal(piBrowserOpenLink({ origin, search: '?plan=evil' }, null), origin + '/');
  assert.equal(piBrowserOpenLink({ origin, search: '' }, 'TIER3'), origin + '/?plan=business');
  assert.equal(piBrowserOpenLink({ origin, search: '?plan=nope' }, 'FREE'), origin + '/');
});

test('auth provider times out only outside Pi Browser and guards late responses', () => {
  const auth = src('providers/AuthProvider.tsx');
  assert.match(auth, /OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS/);
  assert.match(auth, /} else if \(!insidePi\) {/);
  assert.match(auth, /OPEN_IN_PI_BROWSER_MESSAGE/);
  assert.match(auth, /coordinator\.current\.isStale\(call\)/);
  assert.match(auth, /signedInRef\.current/);
  // Inside Pi Browser the prompt is never aborted by the short timeout.
  assert.match(auth, /PI_BROWSER_SIGNIN_HINT_MS/);
  const sdk = src('providers/PiSDKProvider.tsx');
  assert.match(sdk, /Pi SDK init timeout/);
  assert.match(sdk, /BOOT_DEADLINE_MS/);
});

test('fallback notice offers a copyable link and no extra Sign in with Pi control', () => {
  const notice = src('components/pi/PiBrowserSignInNotice.tsx');
  assert.match(notice, /Open in Pi Browser/);
  assert.match(notice, /data-pi-browser-link/);
  assert.match(notice, /Copy link/);
  assert.doesNotMatch(notice, /Sign in with Pi<\/Button>/);
  assert.match(notice, /min-h-\[44px\]/);
  assert.doesNotMatch(notice, /\$|π/);
});
