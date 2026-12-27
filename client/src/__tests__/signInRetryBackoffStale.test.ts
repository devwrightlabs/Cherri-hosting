import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createPiAuthCoordinator } from '../lib/piAuthCoordinator';

const tick = () => new Promise((r) => setTimeout(r, 0));
const auth = fs.readFileSync(path.join(__dirname, '..', 'providers', 'AuthProvider.tsx'), 'utf8');

test('sign-out during the retry back-off makes the failed call stale', async () => {
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const failed = c.start(() => Promise.reject(new Error('cancelled')), true);
  await tick();
  assert.equal(c.isStale(failed), false, 'before sign-out a retry would be allowed');
  c.invalidate(); // user signs out during the 1-2s wait
  assert.equal(c.isStale(failed), true, 'after sign-out the loop must stop instead of retrying');
});

test('manual sign-in during the retry back-off makes the older failed call stale', async () => {
  const c = createPiAuthCoordinator({ maxReuseAgeMs: 60_000 });
  const failed = c.start(() => Promise.reject(new Error('cancelled')), true);
  await tick();
  // User taps Sign in during the wait; previous call settled, so this is fresh.
  const manual = c.start(() => new Promise(() => undefined), true);
  assert.notEqual(manual.id, failed.id);
  assert.equal(c.isStale(failed), true, 'older loop must stop so it cannot abandon the user prompt');
  assert.equal(c.isStale(manual), false, 'the user prompt stays valid');
});

test('provider checks isStale after the back-off and before starting a fresh retry', () => {
  const wait = auth.indexOf('await new Promise((r) => setTimeout(r, 1_000 * Math.pow(2, i)));');
  assert.ok(wait > 0);
  const afterWait = auth.slice(wait, wait + 900);
  const staleCheck = afterWait.indexOf('if (coord.isStale(thisCall))');
  assert.ok(staleCheck > 0, 'stale check follows the back-off wait');
  assert.match(afterWait.slice(staleCheck, staleCheck + 200), /return;/);
  const loopTop = auth.indexOf('if (i > 0) {');
  const freshStart = auth.indexOf('call = coord.start(', loopTop);
  assert.ok(loopTop > 0 && freshStart > loopTop);
  // Runtime order: back-off wait -> stale check -> next iteration's fresh start.
  assert.ok(loopTop < freshStart && freshStart < wait, 'fresh retry start sits at the top of the loop body');
});
