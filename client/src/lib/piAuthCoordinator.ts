import type { PiAuthResult } from '../types';

/**
 * Coordinates Pi.authenticate() calls so overlapping prompts never stack.
 *
 * - Inside Pi Browser, a retry while an earlier authenticate() call is still
 *   pending reuses that pending call instead of opening a second prompt.
 * - Outside Pi Browser, calls are never reused (a hung SDK call there must not
 *   block a fresh try).
 * - A pending call older than `maxReuseAgeMs` is treated as abandoned: a retry
 *   starts a fresh call, and the abandoned call's eventual result is stale.
 * - Every call carries the sign-out epoch it started in. Results from calls
 *   started before a sign-out, or superseded by a newer fresh call, are stale.
 */

export interface AuthCall {
  id: number;
  epoch: number;
  promise: Promise<PiAuthResult>;
  startedAt: number;
  settled: boolean;
  abandoned: boolean;
  reused: boolean;
}

export interface CoordinatorOptions {
  maxReuseAgeMs: number;
  now?: () => number;
}

export function createPiAuthCoordinator(opts: CoordinatorOptions) {
  const now = opts.now ?? (() => Date.now());
  let nextId = 0;
  let epoch = 0;
  let latestFreshId = 0;
  let pending: AuthCall | null = null;

  function start(authenticate: () => Promise<PiAuthResult>, insidePi: boolean): AuthCall {
    const current = pending;
    if (
      insidePi &&
      current &&
      !current.settled &&
      !current.abandoned &&
      current.epoch === epoch &&
      now() - current.startedAt < opts.maxReuseAgeMs
    ) {
      current.reused = true;
      return current;
    }
    if (current && !current.settled) current.abandoned = true;

    const call: AuthCall = {
      id: ++nextId,
      epoch,
      promise: Promise.resolve().then(authenticate),
      startedAt: now(),
      settled: false,
      abandoned: false,
      reused: false,
    };
    latestFreshId = call.id;
    pending = call;
    const settle = () => {
      call.settled = true;
      if (pending === call) pending = null;
    };
    call.promise.then(settle, settle);
    // Never surface an abandoned call's rejection as unhandled.
    call.promise.catch(() => undefined);
    return call;
  }

  /** True when this call's result must not create or change a session. */
  function isStale(call: AuthCall): boolean {
    if (call.epoch !== epoch) return true;
    if (call.abandoned) return true;
    return call.id !== latestFreshId;
  }

  /** Call on sign-out: anything started before now becomes stale. */
  function invalidate(): void {
    epoch += 1;
    if (pending) pending.abandoned = true;
    pending = null;
  }

  function hasReusablePending(insidePi: boolean): boolean {
    return Boolean(
      insidePi &&
        pending &&
        !pending.settled &&
        !pending.abandoned &&
        pending.epoch === epoch &&
        now() - pending.startedAt < opts.maxReuseAgeMs,
    );
  }

  return { start, isStale, invalidate, hasReusablePending };
}

export type PiAuthCoordinator = ReturnType<typeof createPiAuthCoordinator>;
