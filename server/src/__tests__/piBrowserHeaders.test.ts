/**
 * PiNet metadata helper + Pi Browser CSP / no X-Frame-Options.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PI_BROWSER_CSP, piBrowserHeaderMap } from '../middleware/piBrowserHeaders';
import { buildPinetManifest, pinetManifestHtml } from '../services/pinetManifest';
import { jsonWorkerResponse } from '../adapters/hostedSiteWorker';
import { listHostingTiers, hostingTierForUserTier } from '../config/hostingTiers';

test('Pi Browser CSP allows the Pi SDK, socialchain, and PiNet frame ancestors', () => {
  assert.match(PI_BROWSER_CSP, /script-src 'self' https:\/\/sdk\.minepi\.com/);
  assert.match(PI_BROWSER_CSP, /connect-src 'self' https:\/\/socialchain\.app/);
  assert.match(
    PI_BROWSER_CSP,
    /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/,
  );
  const headers = piBrowserHeaderMap();
  assert.equal(headers['X-Frame-Options'], undefined);
  assert.equal(headers['Content-Security-Policy'], PI_BROWSER_CSP);
});

test('PiNet manifest includes title, URLs, and validation-key status', () => {
  const manifest = buildPinetManifest({
    id: 'proj-1',
    title: 'Cherry Shop',
    description: 'A Pi storefront',
    iconUrl: 'https://cdn.example/icon.png',
    previewUrl: 'https://cherri.example/hosted/proj-1/',
    liveUrl: 'https://cherri.example/hosted/proj-1/',
    hostedUrl: 'https://cherri.example/hosted/proj-1/',
    validationKeyUrl: 'https://cherri.example/hosted/proj-1/validation-key.txt',
    validationKeySet: true,
  });
  assert.equal(manifest.title, 'Cherry Shop');
  assert.equal(manifest.validationKeyStatus, 'SET');
  assert.equal(manifest.openGraph.title, 'Cherry Shop');
  assert.equal(manifest.developPiUrl, 'https://develop.pi');

  const html = pinetManifestHtml(manifest);
  assert.match(html, /og:title/);
  assert.match(html, /Cherry Shop/);

  const unset = buildPinetManifest({
    id: 'proj-1',
    title: 'Cherry Shop',
    description: 'A Pi storefront',
    iconUrl: 'https://cdn.example/icon.png',
    previewUrl: 'https://cherri.example/hosted/proj-1/',
    liveUrl: 'https://cherri.example/hosted/proj-1/',
    hostedUrl: 'https://cherri.example/hosted/proj-1/',
    validationKeyUrl: 'https://cherri.example/hosted/proj-1/validation-key.txt',
    validationKeySet: false,
  });
  assert.equal(unset.validationKeyStatus, 'UNSET');
});

test('JSON worker responses carry Pi Browser headers and omit X-Frame-Options', () => {
  const res = jsonWorkerResponse(200, { ok: true });
  assert.equal(res.headers['X-Frame-Options'], undefined);
  assert.equal(res.headers['Content-Security-Policy'], PI_BROWSER_CSP);
});

test('hosting tiers expose Free and Paid Full-Stack capabilities', () => {
  const tiers = listHostingTiers();
  assert.equal(tiers.length, 2);
  assert.equal(tiers[0].id, 'FREE');
  assert.equal(tiers[1].id, 'FULL_STACK');
  assert.ok(tiers[0].capabilities.some((c) => c.id === 'validation_key'));
  assert.ok(tiers[1].capabilities.some((c) => c.id === 'managed_database'));
  assert.equal(hostingTierForUserTier('FREE'), 'FREE');
  assert.equal(hostingTierForUserTier('TIER1'), 'FULL_STACK');
});
