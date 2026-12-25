import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isKnownSpaRoute, looksLikeStaticFile, normalizeSpaPath } from '../spaRoutes';

test('known Cherri SPA routes are recognized', () => {
  for (const p of ['/', '/pricing', '/support', '/support/abc', '/templates', '/deploy', '/admin/features', '/starters', '/dashboard', '/projects/p1', '/projects/p1/deployments/d1', '/invites/tok', '/terms', '/privacy', '/refunds', '/pricing/']) {
    assert.equal(isKnownSpaRoute(p), true, p);
  }
});

test('unknown routes are not SPA routes', () => {
  for (const p of ['/this-route-does-not-exist-wave3', '/nonexistent-wave3-check', '/support/a/b', '/projects/a/b', '/admin']) {
    assert.equal(isKnownSpaRoute(p), false, p);
  }
  assert.equal(normalizeSpaPath('/pricing/'), '/pricing');
  assert.equal(looksLikeStaticFile('/favicon.ico'), true);
  assert.equal(looksLikeStaticFile('/pricing'), false);
});
