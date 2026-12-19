import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocateTenantIsolation,
  resolveR2ObjectKey,
  assertR2KeyOwnedByProject,
  assertD1NamespaceOwnedByProject,
  assertSameTenant,
  prefixesCollide,
  IsolationViolationError,
} from '../services/isolation/tenantIsolation';
import {
  consumeProjectQuota,
  resetProjectQuotaStore,
  quotaLimitsForTier,
} from '../services/isolation/projectQuota';

const PROJECT_A = '11111111-1111-4111-8111-111111111111';
const PROJECT_B = '22222222-2222-4222-8222-222222222222';

test('isolation keys are deterministic and unique per project', () => {
  const a1 = allocateTenantIsolation(PROJECT_A);
  const a2 = allocateTenantIsolation(PROJECT_A);
  const b = allocateTenantIsolation(PROJECT_B);
  assert.deepEqual(a1, a2);
  assert.notEqual(a1.d1Namespace, b.d1Namespace);
  assert.notEqual(a1.r2Prefix, b.r2Prefix);
  assert.notEqual(a1.workerIsolationKey, b.workerIsolationKey);
  assert.ok(a1.r2Prefix.endsWith('/'));
  assert.equal(prefixesCollide(a1.r2Prefix, b.r2Prefix), false);
});

test('R2 resolver keeps objects inside the tenant prefix', () => {
  const key = resolveR2ObjectKey(PROJECT_A, 'assets/app.js');
  const keys = allocateTenantIsolation(PROJECT_A);
  assert.equal(key, `${keys.r2Prefix}assets/app.js`);
  assert.doesNotThrow(() => assertR2KeyOwnedByProject(PROJECT_A, key));
});

test('cross-tenant R2 prefix traversal is rejected', () => {
  const other = allocateTenantIsolation(PROJECT_B);
  assert.throws(
    () => resolveR2ObjectKey(PROJECT_A, '../' + other.r2Prefix + 'secret.txt'),
    IsolationViolationError,
  );
  assert.throws(
    () => resolveR2ObjectKey(PROJECT_A, '..\\..\\etc\\passwd'),
    IsolationViolationError,
  );
  assert.throws(
    () => resolveR2ObjectKey(PROJECT_A, 'foo/%2e%2e/bar'),
    IsolationViolationError,
  );
  assert.throws(
    () => resolveR2ObjectKey(PROJECT_A, 'ok\0.txt'),
    IsolationViolationError,
  );
  assert.throws(
    () => assertR2KeyOwnedByProject(PROJECT_A, `${other.r2Prefix}index.html`),
    IsolationViolationError,
  );
});

test('D1 namespace from another project is rejected', () => {
  const other = allocateTenantIsolation(PROJECT_B);
  assert.throws(
    () => assertD1NamespaceOwnedByProject(PROJECT_A, other.d1Namespace),
    IsolationViolationError,
  );
  assert.throws(
    () =>
      assertSameTenant({
        callerProjectId: PROJECT_A,
        resourceProjectId: PROJECT_B,
        r2Key: `${other.r2Prefix}index.html`,
      }),
    IsolationViolationError,
  );
});

test('per-app rate limits return 429 with Retry-After semantics', () => {
  resetProjectQuotaStore();
  const limits = quotaLimitsForTier('FREE');
  let lastOk = true;
  for (let i = 0; i < limits.burstLimit; i++) {
    const decision = consumeProjectQuota({ projectId: PROJECT_A, tier: 'FREE' });
    assert.equal(decision.ok, true);
  }
  const blocked = consumeProjectQuota({ projectId: PROJECT_A, tier: 'FREE' });
  lastOk = blocked.ok;
  assert.equal(lastOk, false);
  if (!blocked.ok) {
    assert.equal(blocked.status, 429);
    assert.ok(blocked.retryAfterSeconds >= 1);
    assert.equal(blocked.kind, 'burst_limited');
  }
  // A different project is isolated and still allowed.
  const other = consumeProjectQuota({ projectId: PROJECT_B, tier: 'FREE' });
  assert.equal(other.ok, true);
});

test('payload size cap refuses oversized requests without counting them as 429', () => {
  resetProjectQuotaStore();
  const limits = quotaLimitsForTier('FREE');
  const decision = consumeProjectQuota({
    projectId: PROJECT_A,
    tier: 'FREE',
    payloadBytes: limits.payloadSizeCap + 1,
  });
  assert.equal(decision.ok, false);
  if (!decision.ok) {
    assert.equal(decision.status, 413);
    assert.equal(decision.kind, 'payload_too_large');
  }
});
