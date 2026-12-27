import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  markExplicitSignOut,
  clearExplicitSignOut,
  hasExplicitSignOut,
  shouldAutoSignIn,
  EXPLICIT_SIGN_OUT_KEY,
} from '../lib/explicitSignOut';

function memStore() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}
const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('explicit sign-out marker persists until a manual sign-in clears it', () => {
  const s = memStore();
  assert.equal(hasExplicitSignOut(s), false);
  markExplicitSignOut(s);
  assert.equal(s.getItem(EXPLICIT_SIGN_OUT_KEY), '1');
  assert.equal(hasExplicitSignOut(s), true, 'survives reload because it is in localStorage');
  clearExplicitSignOut(s);
  assert.equal(hasExplicitSignOut(s), false);
});

test('silent auto sign-in is skipped after an explicit sign-out', () => {
  assert.equal(shouldAutoSignIn({ sdkReady: true, hasToken: false, alreadyAttempted: false, explicitSignOut: false }), true);
  assert.equal(shouldAutoSignIn({ sdkReady: true, hasToken: false, alreadyAttempted: false, explicitSignOut: true }), false);
  assert.equal(shouldAutoSignIn({ sdkReady: false, hasToken: false, alreadyAttempted: false, explicitSignOut: false }), false);
  assert.equal(shouldAutoSignIn({ sdkReady: true, hasToken: true, alreadyAttempted: false, explicitSignOut: false }), false);
});

test('sign-out calls POST /api/auth/signout and only clears local state on success', () => {
  const api = src('lib/api.ts');
  assert.match(api, /signOut: \(\) => apiClient\.post\('\/auth\/signout'\)/);
  const auth = src('providers/AuthProvider.tsx');
  const body = auth.slice(auth.indexOf('const signOut = useCallback'), auth.indexOf('const refreshUser'));
  const post = body.indexOf('await authApi.signOut()');
  const fail = body.indexOf('setSignOutError(SIGN_OUT_FAILED_MESSAGE)');
  const clear = body.indexOf("localStorage.removeItem('pi_access_token')");
  assert.ok(post > 0 && fail > post && clear > fail, 'server sign-out first; failure returns before local clear');
  assert.match(body, /catch \{\s*setSignOutError\(SIGN_OUT_FAILED_MESSAGE\);\s*return;/);
  assert.match(body, /markExplicitSignOut\(\)/);
  assert.match(body, /autoSignInAttempted\.current = true/);
});

test('manual sign-in clears the explicit sign-out marker', () => {
  const auth = src('providers/AuthProvider.tsx');
  const signIn = auth.slice(auth.indexOf('const signIn = useCallback'), auth.indexOf('Auto-trigger authentication'));
  assert.match(signIn, /if \(!opts\?\.silent\) \{[\s\S]*clearExplicitSignOut\(\)/);
  assert.match(auth, /explicitSignOut: explicitSignOutRef\.current \|\| hasExplicitSignOut\(\)/);
});

test('sign-out failure message is shown where Sign out lives', () => {
  assert.match(src('pages/Pricing.tsx'), /data-signout-error/);
  assert.match(src('components/PiAuth.tsx'), /data-signout-error/);
});
