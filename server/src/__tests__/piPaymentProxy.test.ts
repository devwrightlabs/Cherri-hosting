/**
 * Managed Pi payment proxy: auth, price/order policy, and idempotent
 * approve/complete ledger behaviour. Pi Platform calls are injected fakes —
 * these tests never hit the network and never expose an API key.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approveProjectPayment,
  completeProjectPayment,
  hashProxyKey,
  PaymentProxyError,
  type PaymentProxyDeps,
  type ProxyLedgerEntry,
  type ProxyProjectRecord,
} from '../services/piProxy/paymentProxy';

const PROJECT_ID = 'proj_1';
const PROXY_KEY = 'proxy_live_test_key_aaaaaaaa';
const API_KEY = 'pi_server_secret_never_expose';

function payment(overrides: Record<string, unknown> = {}) {
  return {
    identifier: 'pay_1',
    user_uid: 'pioneer_1',
    amount: 3.14,
    memo: 'order-42 coffee',
    metadata: { orderId: 'order-42' },
    status: {
      developer_approved: false,
      transaction_verified: false,
      developer_completed: false,
      cancelled: false,
      user_cancelled: false,
    },
    transaction: null as { txid: string; verified: boolean; _link: string } | null,
    ...overrides,
  };
}

function makeDeps(opts?: {
  project?: Partial<ProxyProjectRecord>;
  payment?: ReturnType<typeof payment>;
  ledger?: ProxyLedgerEntry | null;
}): PaymentProxyDeps & {
  calls: { approve: number; complete: number; get: number };
  ledger: Map<string, ProxyLedgerEntry>;
} {
  const calls = { approve: 0, complete: 0, get: 0 };
  const ledger = new Map<string, ProxyLedgerEntry>();
  if (opts?.ledger) ledger.set(`${PROJECT_ID}:${opts.ledger.paymentId}`, opts.ledger);

  const project: ProxyProjectRecord = {
    id: PROJECT_ID,
    piProxyKeyHash: hashProxyKey(PROXY_KEY),
    piApiKeyEncrypted: 'enc:' + API_KEY,
    paymentPolicy: { allowedAmounts: [3.14], maxAmount: 10, requiredMemoPrefix: 'order-' },
    ...opts?.project,
  };

  const currentPayment = opts?.payment ?? payment();

  return {
    calls,
    ledger,
    async loadProject(id) {
      return id === PROJECT_ID ? project : null;
    },
    decryptApiKey(encrypted) {
      assert.equal(encrypted.startsWith('enc:'), true);
      return encrypted.slice(4);
    },
    async getLedger(projectId, paymentId) {
      return ledger.get(`${projectId}:${paymentId}`) ?? null;
    },
    async upsertLedger(entry) {
      ledger.set(`${entry.projectId}:${entry.paymentId}`, entry);
      return entry;
    },
    pi: {
      async getPayment(paymentId, apiKey) {
        calls.get += 1;
        assert.equal(apiKey, API_KEY);
        assert.equal(paymentId, currentPayment.identifier);
        return currentPayment;
      },
      async approvePayment(paymentId, apiKey) {
        calls.approve += 1;
        assert.equal(apiKey, API_KEY);
        currentPayment.status.developer_approved = true;
        return { ...currentPayment, identifier: paymentId };
      },
      async completePayment(paymentId, txid, apiKey) {
        calls.complete += 1;
        assert.equal(apiKey, API_KEY);
        currentPayment.status.developer_completed = true;
        currentPayment.transaction = { txid, verified: true, _link: '' };
        return { ...currentPayment, identifier: paymentId };
      },
    },
  };
}

test('approve rejects a missing or wrong project proxy key', async () => {
  const deps = makeDeps();
  await assert.rejects(
    () =>
      approveProjectPayment(deps, {
        projectId: PROJECT_ID,
        proxyKey: 'wrong-key',
        paymentId: 'pay_1',
      }),
    (err: unknown) => err instanceof PaymentProxyError && err.status === 401,
  );
  assert.equal(deps.calls.approve, 0);
});

test('approve rejects a payment whose amount is outside the project policy', async () => {
  const deps = makeDeps({ payment: payment({ amount: 99 }) });
  await assert.rejects(
    () =>
      approveProjectPayment(deps, {
        projectId: PROJECT_ID,
        proxyKey: PROXY_KEY,
        paymentId: 'pay_1',
      }),
    (err: unknown) => err instanceof PaymentProxyError && err.status === 400,
  );
  assert.equal(deps.calls.approve, 0);
});

test('approve rejects a memo that does not match the order policy', async () => {
  const deps = makeDeps({ payment: payment({ memo: 'unrelated' }) });
  await assert.rejects(
    () =>
      approveProjectPayment(deps, {
        projectId: PROJECT_ID,
        proxyKey: PROXY_KEY,
        paymentId: 'pay_1',
      }),
    (err: unknown) => err instanceof PaymentProxyError && err.status === 400,
  );
});

test('approve records an idempotent ledger entry and forwards to Pi once', async () => {
  const deps = makeDeps();
  const first = await approveProjectPayment(deps, {
    projectId: PROJECT_ID,
    proxyKey: PROXY_KEY,
    paymentId: 'pay_1',
  });
  assert.equal(first.status, 'approved');
  assert.equal(first.paymentId, 'pay_1');
  assert.equal(deps.calls.approve, 1);
  assert.equal(JSON.stringify(first).includes(API_KEY), false);

  const second = await approveProjectPayment(deps, {
    projectId: PROJECT_ID,
    proxyKey: PROXY_KEY,
    paymentId: 'pay_1',
  });
  assert.equal(second.status, 'approved');
  assert.equal(second.idempotent, true);
  assert.equal(deps.calls.approve, 1);
});

test('complete requires a txid, is idempotent, and updates ledger status', async () => {
  const deps = makeDeps({
    ledger: {
      projectId: PROJECT_ID,
      paymentId: 'pay_1',
      amount: 3.14,
      memo: 'order-42 coffee',
      status: 'APPROVED',
      txid: null,
    },
    payment: payment({
      status: {
        developer_approved: true,
        transaction_verified: true,
        developer_completed: false,
        cancelled: false,
        user_cancelled: false,
      },
      transaction: { txid: 'txid_abc', verified: true, _link: '' },
    }),
  });

  await assert.rejects(
    () =>
      completeProjectPayment(deps, {
        projectId: PROJECT_ID,
        proxyKey: PROXY_KEY,
        paymentId: 'pay_1',
        txid: '',
      }),
    (err: unknown) => err instanceof PaymentProxyError && err.status === 400,
  );

  const first = await completeProjectPayment(deps, {
    projectId: PROJECT_ID,
    proxyKey: PROXY_KEY,
    paymentId: 'pay_1',
    txid: 'txid_abc',
  });
  assert.equal(first.status, 'completed');
  assert.equal(first.txid, 'txid_abc');
  assert.equal(deps.calls.complete, 1);
  assert.equal(deps.ledger.get(`${PROJECT_ID}:pay_1`)?.status, 'COMPLETED');

  const second = await completeProjectPayment(deps, {
    projectId: PROJECT_ID,
    proxyKey: PROXY_KEY,
    paymentId: 'pay_1',
    txid: 'txid_abc',
  });
  assert.equal(second.status, 'completed');
  assert.equal(second.idempotent, true);
  assert.equal(deps.calls.complete, 1);
});

test('complete rejects a txid that does not match the Pi payment transaction', async () => {
  const deps = makeDeps({
    payment: payment({
      status: {
        developer_approved: true,
        transaction_verified: true,
        developer_completed: false,
        cancelled: false,
        user_cancelled: false,
      },
      transaction: { txid: 'real_txid', verified: true, _link: '' },
    }),
  });
  await assert.rejects(
    () =>
      completeProjectPayment(deps, {
        projectId: PROJECT_ID,
        proxyKey: PROXY_KEY,
        paymentId: 'pay_1',
        txid: 'forged_txid',
      }),
    (err: unknown) => err instanceof PaymentProxyError && err.status === 400,
  );
  assert.equal(deps.calls.complete, 0);
});
