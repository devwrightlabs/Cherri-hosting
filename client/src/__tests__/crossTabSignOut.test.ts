import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const auth = fs.readFileSync(path.join(__dirname, '..', 'providers', 'AuthProvider.tsx'), 'utf8');
const complete = auth.slice(auth.indexOf('const completeSignIn = useCallback'), auth.indexOf('const signIn = useCallback'));

test('every sign-in result checkpoint checks the persisted explicit sign-out marker', () => {
  assert.match(complete, /const signedOutElsewhere = \(\) => explicitSignOutRef\.current \|\| hasExplicitSignOut\(\)/);
  const checks = complete.match(/signedOutElsewhere\(\)/g) ?? [];
  assert.ok(checks.length >= 4, 'marker checked before exchange, before request, and after response');
});

test('stale sign-in after an explicit sign-out in any tab clears the cookie again', () => {
  assert.match(auth, /const scheduleStaleCookieCleanup = useCallback/);
  assert.match(auth, /manualSignInSeq\.current !== manualAtCheck/);
  assert.match(complete, /scheduleStaleCookieCleanup\(\)/);
});

test('sign-out is synchronized across tabs via storage events and BroadcastChannel', () => {
  assert.match(auth, /window\.addEventListener\('storage', onStorage\)/);
  assert.match(auth, /new BroadcastChannel\('cherri_auth'\)/);
  assert.match(auth, /broadcastAuth\('explicit-sign-out'\)/);
  const remote = auth.slice(auth.indexOf('const applyRemoteSignOut'), auth.indexOf('const onStorage'));
  for (const needle of ['coordinator.current.invalidate()', 'signedInRef.current = false', 'setUser(null)', 'setToken(null)', 'autoSignInAttempted.current = true']) {
    assert.ok(remote.includes(needle), needle);
  }
});

test('manual sign-in broadcast lets other tabs accept the newer session', () => {
  assert.match(auth, /broadcastAuth\('manual-sign-in'\)/);
  assert.match(auth, /ev\.data === 'manual-sign-in'\) explicitSignOutRef\.current = false/);
});

test('unused signOutCompletedRef is removed', () => {
  assert.doesNotMatch(auth, /signOutCompletedRef/);
});

test('cookie writes use a cross-tab lock and a shared manual sign-in generation', () => {
  assert.match(auth, /withSessionCookieLock/);
  assert.match(auth, /bumpManualSignInGen\(\)/);
  assert.match(auth, /readManualSignInGen\(\) !== genAtCheck/);
  assert.match(auth, /if \(!hasExplicitSignOut\(\)\) return;/);
});

test('a signed-out tab adopts a sign-in completed in another tab', () => {
  assert.match(auth, /adoptRemoteSignIn/);
  assert.match(auth, /broadcastAuth\('signed-in'\)/);
  assert.match(auth, /e\.key === 'pi_access_token' && e\.newValue && !hasExplicitSignOut\(\)/);
});
