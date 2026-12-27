import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPiAuthCoordinator } from '../lib/piAuthCoordinator';

const tick = () => new Promise((r) => setTimeout(r, 0));
const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const auth = src('providers/AuthProvider.tsx');
const signOutBody = auth.slice(auth.indexOf('const signOut = useCallback'), auth.indexOf('const refreshUser'));

test('no conflict markers remain in the combined files', () => {
  for (const f of ['providers/AuthProvider.tsx', 'pages/Pricing.tsx', 'components/PiAuth.tsx']) {
    assert.doesNotMatch(src(f), /^(<<<<<<<|=======|>>>>>>>)/m, f);
  }
});

test('sign-out invalidates in-flight sign-ins before awaiting the server', () => {
  const invalidate = signOutBody.indexOf('coordinator.current.invalidate()');
  const awaitServer = signOutBody.indexOf('await authApi.signOut()');
  assert.ok(invalidate > 0 && awaitServer > invalidate);
});

test('sign-out keeps #52 and #53 behavior and returns on server failure', () => {
  const failReturn = signOutBody.indexOf('setSignOutError(SIGN_OUT_FAILED_MESSAGE)');
  const clearLocal = signOutBody.indexOf("localStorage.removeItem('pi_access_token')");
  assert.ok(failReturn > 0 && clearLocal > failReturn, 'failure returns before local sign-out');
  for (const needle of [
    'await authApi.signOut()',
    'markExplicitSignOut()',
    'signedInRef.current = false',
    'attemptSeq.current += 1',
    'coordinator.current.invalidate()',
    'autoSignInAttempted.current = true',
  ]) {
    assert.ok(signOutBody.includes(needle), needle);
  }
  // Failure path must not clear the signed-in user.
  const catchBlock = signOutBody.slice(signOutBody.indexOf('} catch {'), signOutBody.indexOf('} finally {'));
  assert.doesNotMatch(catchBlock, /setUser\(null\)|setToken\(null\)|markExplicitSignOut/);
});

test('manual sign-in keeps coordinator start and clears the explicit sign-out marker', () => {
  const signIn = auth.slice(auth.indexOf('const signIn = useCallback'), auth.indexOf('Auto-trigger authentication'));
  assert.match(signIn, /coord\.start\(/);
  assert.match(signIn, /clearExplicitSignOut\(\)/);
  assert.match(signIn, /coord\.isStale\(thisCall\)/);
});

test('Pricing keeps plan-resume state and signOutError, and disables Sign out while pending', () => {
  const pricing = src('pages/Pricing.tsx');
  assert.match(pricing, /resumeRequested/);
  assert.match(pricing, /queryPlan/);
  assert.match(pricing, /signOutError/);
  assert.match(pricing, /disabled=\{Boolean\(isSigningOut\)\}/);
  assert.match(src('components/PiAuth.tsx'), /disabled=\{Boolean\(isSigningOut\)\}/);
});

test('stale sign-in after completed sign-out triggers cookie cleanup unless a newer manual sign-in started', () => {
  assert.match(auth, /signOutCompletedRef\.current &&/);
  assert.match(auth, /manualSignInSeq\.current !== manualAtCheck/);
  assert.match(auth, /await cookieOps\.current\.catch/);
});

test('coordinator: sign-in pending during sign-out becomes stale once sign-out starts', async () => {
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  let resolve!: (v: { accessToken: string }) => void;
  const inflight = c.start(() => new Promise((r) => { resolve = r; }), true);
  await tick();
  c.invalidate(); // sign-out starts
  resolve({ accessToken: 'late' });
  await tick();
  assert.equal(c.isStale(inflight), true);
});

test('coordinator: manual sign-in after sign-out is fresh and valid', async () => {
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const before = c.start(() => new Promise(() => undefined), true);
  c.invalidate();
  const manual = c.start(() => Promise.resolve({ accessToken: 'new' }), true);
  await tick();
  assert.equal(manual.reused, false);
  assert.equal(c.isStale(before), true);
  assert.equal(c.isStale(manual), false);
});
