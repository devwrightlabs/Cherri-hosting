import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPiAuthCoordinator } from '../lib/piAuthCoordinator';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('inside Pi Browser a retry reuses the still-pending authenticate call', async () => {
  let calls = 0;
  const d = deferred<{ accessToken: string }>();
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const first = c.start(() => { calls++; return d.promise; }, true); // silent page-load prompt
  const retry = c.start(() => { calls++; return Promise.resolve({ accessToken: 'x' }); }, true);
  await tick();
  assert.equal(calls, 1, 'retry must not open a second Pi prompt');
  assert.equal(retry.promise, first.promise);
  assert.equal(retry.reused, true);
  d.resolve({ accessToken: 'ok' });
  await tick();
  assert.equal(c.isStale(first), false, 'shared result still completes sign-in');
  assert.equal(c.isStale(retry), false);
});

test('outside Pi Browser a retry starts a fresh call and the older hung call is stale', async () => {
  let calls = 0;
  const hung = deferred<{ accessToken: string }>();
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const first = c.start(() => { calls++; return hung.promise; }, false);
  const retry = c.start(() => { calls++; return Promise.resolve({ accessToken: "fresh" }); }, false);
  await tick();
  assert.equal(calls, 2);
  assert.notEqual(retry.id, first.id);
  assert.equal(c.isStale(first), true);
  assert.equal(c.isStale(retry), false);
});

test('a settled call is never reused, so a rejected prompt can be retried', async () => {
  let calls = 0;
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const first = c.start(() => { calls++; return Promise.reject(new Error('cancelled')); }, true);
  await tick();
  const retry = c.start(() => { calls++; return Promise.resolve({ accessToken: 'ok' }); }, true);
  await tick();
  assert.equal(calls, 2);
  assert.equal(retry.reused, false);
  assert.equal(c.isStale(first), true);
});

test('a hung pending call stops being reused after the reuse window, so retries are not blocked forever', async () => {
  let t = 0;
  let calls = 0;
  const hung = deferred<{ accessToken: string }>();
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000, now: () => t });
  const first = c.start(() => { calls++; return hung.promise; }, true);
  t = 30_000;
  assert.equal(c.hasReusablePending(true), true);
  const mid = c.start(() => { calls++; return hung.promise; }, true);
  assert.equal(mid.id, first.id);
  t = 60_001;
  assert.equal(c.hasReusablePending(true), false);
  const later = c.start(() => { calls++; return Promise.resolve({ accessToken: "new" }); }, true);
  await tick();
  assert.equal(calls, 2, 'after the window a retry starts a fresh call');
  assert.equal(c.isStale(later), false);
  hung.resolve({ accessToken: 'late-old' });
  await tick();
  assert.equal(c.isStale(first), true, 'abandoned hung call result is ignored');
});

test('results from calls started before sign-out are ignored', async () => {
  const d = deferred<{ accessToken: string }>();
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const before = c.start(() => d.promise, true);
  c.invalidate(); // sign out
  d.resolve({ accessToken: 'late-after-signout' });
  await tick();
  assert.equal(c.isStale(before), true);
  const after = c.start(() => Promise.resolve({ accessToken: 'again' }), true);
  assert.notEqual(after.id, before.id, 'post sign-out sign-in does not reuse the pre sign-out call');
  assert.equal(after.reused, false);
  assert.equal(c.isStale(after), false);
});

test('provider wires reuse, silent timeout, and keeps server verification', () => {
  const auth = fs.readFileSync(path.join(__dirname, '..', 'providers', 'AuthProvider.tsx'), 'utf8');
  assert.match(auth, /coord\.start\([\s\S]*?insidePi,\s*\)/);
  assert.match(auth, /Silent Pi sign-in timed out/);
  assert.match(auth, /insidePi \? PI_BROWSER_SIGNIN_RELEASE_MS : OUTSIDE_PI_BROWSER_SIGNIN_TIMEOUT_MS/);
  assert.match(auth, /coordinator\.current\.invalidate\(\)/);
  assert.match(auth, /authApi\.signIn\(accessToken\)/);
  assert.match(auth, /coordinator\.current\.isStale\(call\)/);
});
