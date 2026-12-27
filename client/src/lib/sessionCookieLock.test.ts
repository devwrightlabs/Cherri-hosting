import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MANUAL_SIGN_IN_GEN_KEY,
  SESSION_COOKIE_LEASE_KEY,
  bumpManualSignInGen,
  readManualSignInGen,
  withSessionCookieLock,
} from './sessionCookieLock';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() { return map.size; },
    clear() { map.clear(); },
    getItem(key: string) { return map.has(key) ? map.get(key)! : null; },
    key(index: number) { return [...map.keys()][index] ?? null; },
    removeItem(key: string) { map.delete(key); },
    setItem(key: string, value: string) { map.set(key, String(value)); },
  };
}

function queueLocks() {
  let chain = Promise.resolve();
  return {
    request<T>(_name: string, callback: () => Promise<T> | T): Promise<T> {
      const run = chain.then(() => callback());
      chain = run.then(() => undefined, () => undefined);
      return run;
    },
  };
}

test('web lock orders a stale cleanup before a newer sign-in cookie write', async () => {
  const locks = queueLocks();
  const events: string[] = [];
  let releaseCleanup!: () => void;
  const cleanupGate = new Promise<void>((resolve) => { releaseCleanup = resolve; });

  const cleanup = withSessionCookieLock(async () => {
    events.push('cleanup-start');
    await cleanupGate;
    events.push('cleanup-clear');
  }, { locks });

  await new Promise((r) => setTimeout(r, 10));
  const newer = withSessionCookieLock(async () => {
    events.push('newer-signin');
  }, { locks });

  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(events, ['cleanup-start']);
  releaseCleanup();
  await Promise.all([cleanup, newer]);
  assert.deepEqual(events, ['cleanup-start', 'cleanup-clear', 'newer-signin']);
});

test('newer sign-in holding the lock finishes before a later stale cleanup', async () => {
  const locks = queueLocks();
  const events: string[] = [];
  let releaseSignIn!: () => void;
  const gate = new Promise<void>((resolve) => { releaseSignIn = resolve; });
  let generation = 0;
  let marker = true;
  let cookie = 'signed-out';

  const newer = withSessionCookieLock(async () => {
    events.push('newer-start');
    generation += 1;
    marker = false;
    await gate;
    cookie = 'newer-session';
    events.push('newer-cookie');
  }, { locks });

  await new Promise((r) => setTimeout(r, 10));
  const genAtCheck = 0;
  const cleanup = withSessionCookieLock(async () => {
    events.push('cleanup-check');
    if (generation !== genAtCheck || !marker) {
      events.push('cleanup-skip');
      return;
    }
    cookie = 'cleared';
    events.push('cleanup-clear');
  }, { locks });

  releaseSignIn();
  await Promise.all([newer, cleanup]);
  assert.equal(cookie, 'newer-session');
  assert.deepEqual(events, ['newer-start', 'newer-cookie', 'cleanup-check', 'cleanup-skip']);
});

test('localStorage lease fallback serializes cookie writes across tabs', async () => {
  const storage = memoryStorage();
  const events: string[] = [];
  let releaseFirst!: () => void;
  const gate = new Promise<void>((resolve) => { releaseFirst = resolve; });

  const first = withSessionCookieLock(async () => {
    events.push('tab-a-start');
    await gate;
    events.push('tab-a-end');
  }, { locks: null, storage });

  await new Promise((r) => setTimeout(r, 15));
  const second = withSessionCookieLock(async () => {
    events.push('tab-b');
  }, { locks: null, storage });

  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(events, ['tab-a-start']);
  assert.ok(storage.getItem(SESSION_COOKIE_LEASE_KEY));
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ['tab-a-start', 'tab-a-end', 'tab-b']);
  assert.equal(storage.getItem(SESSION_COOKIE_LEASE_KEY), null);
});

test('manual sign-in generation is shared through storage', () => {
  const storage = memoryStorage();
  assert.equal(readManualSignInGen(storage), 0);
  assert.equal(bumpManualSignInGen(storage), 1);
  assert.equal(bumpManualSignInGen(storage), 2);
  assert.equal(storage.getItem(MANUAL_SIGN_IN_GEN_KEY), '2');
  assert.equal(readManualSignInGen(storage), 2);
});
