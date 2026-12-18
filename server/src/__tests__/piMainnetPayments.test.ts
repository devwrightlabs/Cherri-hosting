/**
 * Mainnet gating and the Pi payment lifecycle.
 *
 * The Platform client and the database are fakes. Nothing in this file
 * contacts api.minepi.com or writes a real charge.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { serverKeyFor } from '../utils/piEnv';
import { formatMainnetReport, mainnetReadiness } from '../utils/piMainnet';
import { TIER1_PRICE_PI } from '../utils/constants';
import { PiPayment } from '../services/piPaymentService';
import {
  approveServerPayment,
  cancelServerPayment,
  clientAmountConflicts,
  completeServerPayment,
  confirmRefund,
  paymentNetworkMatches,
  recoverIncompletePayment,
  requestRefund,
} from '../services/paymentFlow';
import { PaymentFlowError } from '../services/paymentTypes';
import type {
  LedgerRow,
  PaymentDeps,
  PaymentStore,
  PiClient,
  QuoteRow,
  StoredUser,
  SubscriptionRow,
} from '../services/paymentTypes';

const CALLER = { id: 'user-1', piUserId: 'pi-user-1' };
const SECRET = 'super-secret-mainnet-key';

const READY_ENV: NodeJS.ProcessEnv = {
  MAINNET_ENABLED: 'true',
  PI_NETWORK: 'mainnet',
  PI_API_KEY_MAINNET: SECRET,
  PI_SANDBOX: 'false',
  NODE_ENV: 'production',
};

function flags(over: Partial<PiPayment['status']> = {}): PiPayment['status'] {
  return {
    developer_approved: false,
    transaction_verified: false,
    developer_completed: false,
    cancelled: false,
    user_cancelled: false,
    ...over,
  };
}

function payment(over: Partial<PiPayment> & Pick<PiPayment, 'identifier' | 'amount'>): PiPayment {
  return {
    user_uid: 'pi-user-1',
    memo: 'Cherri Hosting',
    metadata: { env: 'testnet' },
    created_at: '2026-12-18T00:00:00.000Z',
    network: 'Pi Testnet',
    direction: 'user_to_app',
    transaction: null,
    ...over,
    status: flags(over.status),
  };
}

function piBook(initial: PiPayment[]) {
  const book = new Map(initial.map((row) => [row.identifier, structuredClone(row)]));
  const calls = { get: 0, approve: 0, complete: 0, cancel: 0 };
  const pi: PiClient = {
    async getPayment(id) {
      calls.get += 1;
      const row = book.get(id);
      if (!row) throw new Error(`unknown payment ${id}`);
      return structuredClone(row);
    },
    async approvePayment(id) {
      calls.approve += 1;
      const row = book.get(id);
      if (!row) throw new Error(`unknown payment ${id}`);
      row.status.developer_approved = true;
      return structuredClone(row);
    },
    async completePayment(id, txid) {
      calls.complete += 1;
      const row = book.get(id);
      if (!row) throw new Error(`unknown payment ${id}`);
      row.status.developer_approved = true;
      row.status.developer_completed = true;
      row.status.transaction_verified = true;
      row.transaction = { txid, verified: true, _link: 'https://example.invalid/tx' };
      return structuredClone(row);
    },
    async cancelPayment(id) {
      calls.cancel += 1;
      const row = book.get(id);
      if (!row) throw new Error(`unknown payment ${id}`);
      row.status.cancelled = true;
      return structuredClone(row);
    },
  };
  return { pi, calls, book };
}

function memoryStore(users: StoredUser[], quotes: QuoteRow[] = []) {
  const userMap = new Map(users.map((user) => [user.id, { ...user }]));
  const byPi = new Map(users.map((user) => [user.piUserId, user.id]));
  const quoteMap = new Map(quotes.map((quote) => [quote.id, { ...quote }]));
  const subs: SubscriptionRow[] = [];
  const ledgers = new Map<string, LedgerRow>();
  let seq = 0;

  const store: PaymentStore = {
    async findQuote(id) {
      const quote = quoteMap.get(id);
      return quote ? { ...quote } : null;
    },
    async bindQuote(id, paymentId) {
      const quote = quoteMap.get(id);
      if (!quote) return 'conflict';
      if (quote.paymentId === null) {
        quote.paymentId = paymentId;
        return 'bound';
      }
      return quote.paymentId === paymentId ? 'same' : 'conflict';
    },
    async findSubscriptionByTxid(txid) {
      const sub = subs.find((row) => row.piTxId === txid);
      return sub ? { ...sub } : null;
    },
    async grantEntitlement(input) {
      const existing = subs.find((row) => row.piTxId === input.txid);
      if (existing) {
        if (existing.userId !== input.userId) {
          throw new PaymentFlowError(409, 'This transaction is already linked to another account.');
        }
        ledgers.set(input.ledger.paymentId, { ...input.ledger });
        return { ...existing };
      }
      const periodEnd = new Date(input.now);
      periodEnd.setMonth(periodEnd.getMonth() + input.months);
      const sub: SubscriptionRow = {
        id: `sub-${++seq}`,
        userId: input.userId,
        tier: input.tier,
        piTxId: input.txid,
        amount: input.amount,
        status: 'active',
        env: input.env,
        periodStart: new Date(input.now),
        periodEnd,
      };
      subs.push(sub);
      const user = userMap.get(input.userId);
      if (user) user.tier = input.tier;
      if (input.quoteId) {
        const quote = quoteMap.get(input.quoteId);
        if (quote) {
          quote.status = 'PAID';
          quote.txid = input.txid;
          quote.paymentId = input.ledger.paymentId;
        }
      }
      ledgers.set(input.ledger.paymentId, { ...input.ledger });
      return { ...sub };
    },
    async upsertLedger(row) {
      ledgers.set(row.paymentId, { ...row });
    },
    async findLedger(paymentId) {
      const row = ledgers.get(paymentId);
      return row ? { ...row } : null;
    },
    async findUserByPiUserId(piUserId) {
      const id = byPi.get(piUserId);
      const user = id ? userMap.get(id) : undefined;
      return user ? { ...user } : null;
    },
    async cancelSubscriptionByTxid(txid) {
      for (const sub of subs) {
        if (sub.piTxId === txid && sub.status === 'active') sub.status = 'cancelled';
      }
    },
    async findBestActiveSubscription(userId, now) {
      const active = subs
        .filter((sub) => sub.userId === userId && sub.status === 'active' && sub.periodEnd >= now)
        .sort((a, b) => b.periodEnd.getTime() - a.periodEnd.getTime());
      return active[0] ? { ...active[0] } : null;
    },
    async setUserTier(userId, tier) {
      const user = userMap.get(userId);
      if (user) user.tier = tier;
    },
  };

  return { store, userMap, quoteMap, subs, ledgers };
}

function deps(pi: PiClient, store: PaymentStore, env: NodeJS.ProcessEnv = {}): PaymentDeps {
  return { pi, store, env, now: () => new Date('2026-12-18T12:00:00.000Z') };
}

const quote = (over: Partial<QuoteRow> = {}): QuoteRow => ({
  id: 'quote-1',
  userId: 'user-1',
  plan: 'BUILDER',
  env: 'testnet',
  status: 'PENDING',
  paymentId: null,
  txid: null,
  quotedPiAmount: 12.5,
  expiresAt: new Date('2026-12-18T12:10:00.000Z'),
  ...over,
});

test('mainnet checklist refuses every half-configured combination', () => {
  const cases: Array<{ name: string; env: NodeJS.ProcessEnv }> = [
    { name: 'key only', env: { PI_API_KEY_MAINNET: SECRET, NODE_ENV: 'production' } },
    { name: 'flag without network', env: { MAINNET_ENABLED: 'true', PI_API_KEY_MAINNET: SECRET, NODE_ENV: 'production' } },
    { name: 'network without flag', env: { PI_NETWORK: 'mainnet', PI_API_KEY_MAINNET: SECRET, NODE_ENV: 'production' } },
    { name: 'wrong network case', env: { ...READY_ENV, PI_NETWORK: 'Mainnet' } },
    { name: 'blank key', env: { ...READY_ENV, PI_API_KEY_MAINNET: '   ' } },
    { name: 'sandbox on', env: { ...READY_ENV, PI_SANDBOX: 'true' } },
    { name: 'development', env: { ...READY_ENV, NODE_ENV: 'development' } },
    { name: 'test runtime', env: { ...READY_ENV, NODE_ENV: 'test' } },
    { name: 'enabled not exactly true', env: { ...READY_ENV, MAINNET_ENABLED: 'TRUE' } },
  ];
  for (const entry of cases) {
    const readiness = mainnetReadiness(entry.env);
    assert.equal(readiness.ready, false, entry.name);
    assert.ok(readiness.blockedReasons.length > 0, entry.name);
    assert.equal(JSON.stringify(readiness).includes(SECRET), false, entry.name);
  }
  const ready = mainnetReadiness(READY_ENV);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.requirements.map((req) => req.id), [
    'MAINNET_ENABLED',
    'PI_NETWORK',
    'PI_API_KEY_MAINNET',
    'SANDBOX_OFF',
    'PRODUCTION_RUNTIME',
  ]);
  assert.match(formatMainnetReport(ready), /MAINNET READY/);
  assert.match(formatMainnetReport(mainnetReadiness({})), /MAINNET NOT READY/);
  assert.match(formatMainnetReport(mainnetReadiness({})), /VITE_PI_MAINNET_ENABLED/);
});

test('serverKeyFor never returns a mainnet key unless the checklist passes', () => {
  const half = {
    PI_API_KEY_MAINNET: SECRET,
    PI_API_KEY: 'testnet-key',
    NODE_ENV: 'development',
  };
  assert.equal(serverKeyFor('mainnet', half), undefined);
  assert.equal(serverKeyFor('testnet', half), 'testnet-key');
  const ready = { ...READY_ENV, PI_API_KEY: 'testnet-key' };
  assert.equal(serverKeyFor('mainnet', ready), SECRET);
  assert.notEqual(serverKeyFor('mainnet', ready), 'testnet-key');
});

test('readiness CLI lists every requirement and does not print the API key', () => {
  const tsx = path.resolve(__dirname, '../../node_modules/.bin/tsx');
  const serverRoot = path.resolve(__dirname, '../..');
  const blocked = spawnSync(tsx, ['scripts/mainnet-readiness.ts'], {
    cwd: serverRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      MAINNET_ENABLED: 'true',
      PI_NETWORK: 'testnet',
      PI_API_KEY_MAINNET: SECRET,
      PI_SANDBOX: 'yes',
      NODE_ENV: 'test',
    },
  });
  assert.notEqual(blocked.status, 0);
  for (const id of ['MAINNET_ENABLED', 'PI_NETWORK', 'PI_API_KEY_MAINNET', 'SANDBOX_OFF', 'PRODUCTION_RUNTIME']) {
    assert.match(blocked.stdout, new RegExp(id));
  }
  assert.equal(`${blocked.stdout}${blocked.stderr}`.includes(SECRET), false);

  const ready = spawnSync(tsx, ['scripts/mainnet-readiness.ts'], {
    cwd: serverRoot,
    encoding: 'utf8',
    env: { ...process.env, ...READY_ENV },
  });
  assert.equal(ready.status, 0, ready.stderr);
  assert.match(ready.stdout, /MAINNET READY/);
  assert.equal(ready.stdout.includes(SECRET), false);
});

test('approve refuses half-configured mainnet before calling Pi', async () => {
  const book = piBook([payment({ identifier: 'pay-main', amount: TIER1_PRICE_PI, network: 'Pi Network' })]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await approveServerPayment(
    { paymentId: 'pay-main', env: 'mainnet', caller: CALLER },
    deps(book.pi, mem.store, { PI_API_KEY_MAINNET: SECRET, NODE_ENV: 'development' }),
  );
  assert.equal(result.httpStatus, 503);
  assert.equal(result.body.integration, 'pi');
  assert.equal(book.calls.get, 0);
  assert.equal(book.calls.approve, 0);
  assert.equal(JSON.stringify(result.body).includes(SECRET), false);
});

test('approve rejects a tampered Pi amount and cancels the unpaid payment', async () => {
  const book = piBook([payment({ identifier: 'pay-low', amount: 1 })]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await approveServerPayment(
    { paymentId: 'pay-low', env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 400);
  assert.equal(result.body.status, 'cancelled');
  assert.equal(book.calls.approve, 0);
  assert.equal(book.calls.cancel, 1);
  assert.equal(mem.subs.length, 0);
  assert.equal(mem.ledgers.get('pay-low')?.status, 'CANCELLED');
});

test('approve rejects a pegged underpayment and does not grant the quoted tier', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-peg',
      amount: 1,
      metadata: { quoteId: 'quote-1', catalogKey: 'BUILDER', months: 1, env: 'testnet' },
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }], [quote()]);
  const result = await approveServerPayment(
    { paymentId: 'pay-peg', env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 400);
  assert.match(String(result.body.error), /quoted price/);
  assert.equal(book.calls.approve, 0);
  assert.equal(mem.userMap.get('user-1')?.tier, 'FREE');
  assert.equal(mem.quoteMap.get('quote-1')?.status, 'PENDING');
});

test('approve is idempotent once Pi has already approved', async () => {
  const book = piBook([payment({ identifier: 'pay-ok', amount: TIER1_PRICE_PI })]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const used = deps(book.pi, mem.store);
  const first = await approveServerPayment({ paymentId: 'pay-ok', env: 'testnet', caller: CALLER }, used);
  const second = await approveServerPayment({ paymentId: 'pay-ok', env: 'testnet', caller: CALLER }, used);
  assert.equal(first.httpStatus, 200);
  assert.equal(first.body.idempotent, false);
  assert.equal(second.httpStatus, 200);
  assert.equal(second.body.idempotent, true);
  assert.equal(book.calls.approve, 1);
  assert.equal(mem.ledgers.get('pay-ok')?.status, 'APPROVED');
  assert.equal(mem.subs.length, 0);
});

test('complete rejects a client amount that disagrees with Pi', async () => {
  assert.equal(clientAmountConflicts(TIER1_PRICE_PI, TIER1_PRICE_PI), false);
  assert.equal(clientAmountConflicts(TIER1_PRICE_PI, 143), true);
  const book = piBook([
    payment({
      identifier: 'pay-ok',
      amount: TIER1_PRICE_PI,
      status: flags({ developer_approved: true }),
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await completeServerPayment(
    { paymentId: 'pay-ok', txid: 'tx-forged-amount', clientAmount: 143, env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 400);
  assert.match(String(result.body.error), /Client payment amount/);
  assert.equal(book.calls.complete, 0);
  assert.equal(mem.subs.length, 0);
});

test('complete rejects a txid Pi does not report for the payment', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-ok',
      amount: TIER1_PRICE_PI,
      status: flags({ developer_approved: true }),
      transaction: { txid: 'tx-real', verified: false, _link: 'https://example.invalid/tx' },
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await completeServerPayment(
    { paymentId: 'pay-ok', txid: 'tx-forged', clientAmount: TIER1_PRICE_PI, env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 400);
  assert.match(String(result.body.error), /Transaction hash/);
  assert.equal(book.calls.complete, 0);
  assert.equal(mem.subs.length, 0);
});

test('complete records the Pi txid once and is idempotent', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-ok',
      amount: TIER1_PRICE_PI,
      status: flags({ developer_approved: true }),
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const used = deps(book.pi, mem.store);
  const first = await completeServerPayment(
    { paymentId: 'pay-ok', txid: 'tx-abc', clientAmount: TIER1_PRICE_PI, env: 'testnet', caller: CALLER },
    used,
  );
  const second = await completeServerPayment(
    { paymentId: 'pay-ok', txid: 'tx-abc', clientAmount: TIER1_PRICE_PI, env: 'testnet', caller: CALLER },
    used,
  );
  assert.equal(first.httpStatus, 200);
  assert.equal(first.body.tier, 'TIER1');
  assert.equal((first.body.subscription as SubscriptionRow).piTxId, 'tx-abc');
  assert.equal(second.httpStatus, 200);
  assert.equal(second.body.idempotent, true);
  assert.equal(book.calls.complete, 1);
  assert.equal(mem.subs.length, 1);
  assert.equal(mem.ledgers.get('pay-ok')?.status, 'COMPLETED');
  assert.equal(mem.ledgers.get('pay-ok')?.txid, 'tx-abc');
  assert.equal(mem.ledgers.get('pay-ok')?.txVerified, true);
  assert.equal(mem.userMap.get('user-1')?.tier, 'TIER1');
});

test('pegged complete persists the txid on the quote and the ledger', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-peg',
      amount: 12.5,
      metadata: { quoteId: 'quote-1', catalogKey: 'BUILDER', months: 1, env: 'testnet' },
      status: flags({ developer_approved: true }),
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }], [quote()]);
  const result = await completeServerPayment(
    { paymentId: 'pay-peg', txid: 'tx-peg', clientAmount: 12.5, env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.tier, 'TIER1');
  assert.equal(mem.quoteMap.get('quote-1')?.status, 'PAID');
  assert.equal(mem.quoteMap.get('quote-1')?.txid, 'tx-peg');
  assert.equal(mem.ledgers.get('pay-peg')?.txid, 'tx-peg');
});

test('incomplete recovery approves a payment that is still pending', async () => {
  const book = piBook([payment({ identifier: 'pay-pending', amount: TIER1_PRICE_PI })]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await recoverIncompletePayment(
    { paymentId: 'pay-pending', env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.status, 'pending');
  assert.equal(book.calls.approve, 1);
  assert.equal(book.calls.complete, 0);
  assert.equal(mem.subs.length, 0);
  assert.equal(mem.ledgers.get('pay-pending')?.status, 'APPROVED');
});

test('incomplete recovery completes a chain payment and a second call does not grant twice', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-chain',
      amount: TIER1_PRICE_PI,
      status: flags({ developer_approved: true }),
      transaction: { txid: 'tx-chain', verified: false, _link: 'https://example.invalid/tx' },
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const used = deps(book.pi, mem.store);
  const first = await recoverIncompletePayment({ paymentId: 'pay-chain', env: 'testnet', caller: CALLER }, used);
  const second = await recoverIncompletePayment({ paymentId: 'pay-chain', env: 'testnet', caller: CALLER }, used);
  assert.equal(first.body.status, 'completed');
  assert.equal(first.body.tier, 'TIER1');
  assert.equal(second.body.status, 'already_completed');
  assert.equal(book.calls.complete, 1);
  assert.equal(mem.subs.length, 1);
  assert.equal(mem.subs[0].piTxId, 'tx-chain');
  assert.equal(mem.ledgers.get('pay-chain')?.txid, 'tx-chain');
});

test('incomplete recovery reconciles a payment Pi already completed', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-done',
      amount: TIER1_PRICE_PI,
      status: flags({ developer_approved: true, developer_completed: true, transaction_verified: true }),
      transaction: { txid: 'tx-done', verified: true, _link: 'https://example.invalid/tx' },
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await recoverIncompletePayment(
    { paymentId: 'pay-done', env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 200);
  assert.equal(result.body.status, 'already_completed');
  assert.equal(book.calls.complete, 0);
  assert.equal(mem.subs.length, 1);
  assert.equal(mem.ledgers.get('pay-done')?.txid, 'tx-done');
});

test('incomplete recovery of a bad on-chain amount does not complete or grant', async () => {
  const book = piBook([
    payment({
      identifier: 'pay-bad',
      amount: 1,
      transaction: { txid: 'tx-bad', verified: true, _link: 'https://example.invalid/tx' },
    }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await recoverIncompletePayment(
    { paymentId: 'pay-bad', env: 'testnet', caller: CALLER },
    deps(book.pi, mem.store),
  );
  assert.equal(result.httpStatus, 400);
  assert.equal(result.body.status, 'refund_required');
  assert.equal(book.calls.complete, 0);
  assert.equal(book.calls.cancel, 0);
  assert.equal(mem.subs.length, 0);
  assert.equal(mem.ledgers.get('pay-bad')?.status, 'REFUND_REQUIRED');
  assert.equal(mem.ledgers.get('pay-bad')?.txid, 'tx-bad');
});

test('cancel is idempotent and will not cancel a payment that already has a txid', async () => {
  const open = piBook([payment({ identifier: 'pay-open', amount: TIER1_PRICE_PI })]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const used = deps(open.pi, mem.store);
  const first = await cancelServerPayment({ paymentId: 'pay-open', env: 'testnet', caller: CALLER }, used);
  const second = await cancelServerPayment({ paymentId: 'pay-open', env: 'testnet', caller: CALLER }, used);
  assert.equal(first.httpStatus, 200);
  assert.equal(first.body.status, 'cancelled');
  assert.equal(second.body.idempotent, true);
  assert.equal(open.calls.cancel, 1);

  const chained = piBook([
    payment({
      identifier: 'pay-chain',
      amount: TIER1_PRICE_PI,
      transaction: { txid: 'tx-keep', verified: true, _link: 'https://example.invalid/tx' },
    }),
  ]);
  const chainedMem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const refused = await cancelServerPayment(
    { paymentId: 'pay-chain', env: 'testnet', caller: CALLER },
    deps(chained.pi, chainedMem.store),
  );
  assert.equal(refused.httpStatus, 409);
  assert.equal(refused.body.status, 'refund_required');
  assert.equal(chained.calls.cancel, 0);
  assert.equal(chainedMem.ledgers.get('pay-chain')?.txid, 'tx-keep');
});

test('mainnet network mismatch is rejected even when the checklist passes', async () => {
  assert.equal(paymentNetworkMatches('Pi Network', 'mainnet'), true);
  assert.equal(paymentNetworkMatches('Pi Testnet', 'mainnet'), false);
  assert.equal(paymentNetworkMatches(undefined, 'mainnet'), false);
  const book = piBook([
    payment({ identifier: 'pay-net', amount: TIER1_PRICE_PI, network: 'Pi Testnet', metadata: { env: 'mainnet' } }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const result = await approveServerPayment(
    { paymentId: 'pay-net', env: 'mainnet', caller: CALLER },
    deps(book.pi, mem.store, READY_ENV),
  );
  assert.equal(result.httpStatus, 400);
  assert.match(String(result.body.error), /network/);
  assert.equal(book.calls.approve, 0);
  assert.equal(book.calls.get, 1);
});

test('refund request records state and confirm verifies txid without sending Pi', async () => {
  const original = payment({
    identifier: 'pay-ok',
    amount: TIER1_PRICE_PI,
    status: flags({ developer_approved: true }),
  });
  const book = piBook([original]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'FREE' }]);
  const used = deps(book.pi, mem.store);
  const completed = await completeServerPayment(
    { paymentId: 'pay-ok', txid: 'tx-paid', clientAmount: TIER1_PRICE_PI, env: 'testnet', caller: CALLER },
    used,
  );
  assert.equal(completed.httpStatus, 200);

  const requested = await requestRefund({ paymentId: 'pay-ok', env: 'testnet', caller: CALLER }, used);
  assert.equal(requested.body.status, 'refund_required');
  assert.deepEqual(requested.body.refundMetadata, { refundFor: 'pay-ok' });
  assert.equal(book.calls.approve, 0);
  assert.equal(book.calls.cancel, 0);

  book.book.set(
    'refund-1',
    payment({
      identifier: 'refund-1',
      amount: TIER1_PRICE_PI,
      direction: 'app_to_user',
      metadata: { refundFor: 'pay-ok', env: 'testnet' },
      status: flags({ developer_approved: true, developer_completed: true, transaction_verified: true }),
      transaction: { txid: 'tx-refund', verified: true, _link: 'https://example.invalid/refund' },
    }),
  );

  const confirmed = await confirmRefund(
    { originalPaymentId: 'pay-ok', refundPaymentId: 'refund-1', env: 'testnet' },
    used,
  );
  assert.equal(confirmed.httpStatus, 200);
  assert.equal(confirmed.body.refundTxid, 'tx-refund');
  assert.equal(mem.ledgers.get('pay-ok')?.status, 'REFUNDED');
  assert.equal(mem.ledgers.get('pay-ok')?.refundTxid, 'tx-refund');
  assert.equal(mem.subs[0].status, 'cancelled');
  assert.equal(mem.userMap.get('user-1')?.tier, 'FREE');

  const again = await confirmRefund(
    { originalPaymentId: 'pay-ok', refundPaymentId: 'refund-1', env: 'testnet' },
    used,
  );
  assert.equal(again.body.idempotent, true);
  assert.equal(mem.subs.filter((sub) => sub.status === 'active').length, 0);
});

test('refund confirmation rejects amount, direction, verification, and metadata mismatches', async () => {
  const base = payment({
    identifier: 'pay-ok',
    amount: TIER1_PRICE_PI,
    status: flags({ developer_completed: true, transaction_verified: true, developer_approved: true }),
    transaction: { txid: 'tx-paid', verified: true, _link: 'https://example.invalid/tx' },
  });
  function refund(over: Partial<PiPayment>): PiPayment {
    return payment({
      identifier: 'refund-1',
      amount: TIER1_PRICE_PI,
      direction: 'app_to_user',
      metadata: { refundFor: 'pay-ok' },
      status: flags({ developer_completed: true, transaction_verified: true }),
      transaction: { txid: 'tx-refund', verified: true, _link: 'https://example.invalid/refund' },
      ...over,
    });
  }
  const cases: Array<{ name: string; row: PiPayment; pattern: RegExp }> = [
    { name: 'direction', row: refund({ direction: 'user_to_app' }), pattern: /app-to-user/ },
    { name: 'amount', row: refund({ amount: TIER1_PRICE_PI - 1 }), pattern: /amount/ },
    {
      name: 'unverified',
      row: refund({
        status: flags({ developer_completed: false, transaction_verified: false }),
        transaction: { txid: 'tx-refund', verified: false, _link: 'https://example.invalid/refund' },
      }),
      pattern: /not verified/,
    },
    { name: 'metadata', row: refund({ metadata: { env: 'testnet' } }), pattern: /metadata/ },
  ];
  for (const entry of cases) {
    const book = piBook([structuredClone(base), entry.row]);
    const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'TIER1' }]);
    const result = await confirmRefund(
      { originalPaymentId: 'pay-ok', refundPaymentId: 'refund-1', env: 'testnet' },
      deps(book.pi, mem.store),
    );
    assert.equal(result.httpStatus, 400, entry.name);
    assert.match(String(result.body.error), entry.pattern, entry.name);
    assert.equal(mem.ledgers.get('pay-ok')?.status, undefined, entry.name);
  }
});

test('refund confirmation refuses mainnet when the checklist is incomplete', async () => {
  const book = piBook([
    payment({ identifier: 'pay-ok', amount: TIER1_PRICE_PI, network: 'Pi Network' }),
    payment({ identifier: 'refund-1', amount: TIER1_PRICE_PI, network: 'Pi Network', direction: 'app_to_user' }),
  ]);
  const mem = memoryStore([{ id: 'user-1', piUserId: 'pi-user-1', tier: 'TIER1' }]);
  const result = await confirmRefund(
    { originalPaymentId: 'pay-ok', refundPaymentId: 'refund-1', env: 'mainnet' },
    deps(book.pi, mem.store, { PI_API_KEY_MAINNET: SECRET, MAINNET_ENABLED: 'true' }),
  );
  assert.equal(result.httpStatus, 503);
  assert.equal(book.calls.get, 0);
  assert.equal(JSON.stringify(result.body).includes(SECRET), false);
});
