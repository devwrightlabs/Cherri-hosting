/**
 * Server-side Pi payment lifecycle.
 *
 * Approve, complete, incomplete-payment recovery, cancellation, and refund
 * confirmation all share one set of rules:
 *   - mainnet calls are refused unless the readiness checklist passes
 *   - the Pi Platform amount, payer, network, and txid are authoritative
 *   - a client-supplied amount or txid that disagrees is rejected
 *   - approve / complete / cancel / recovery are idempotent
 *   - a txid is stored only after the Platform reports it
 *   - this module never creates or broadcasts an app-to-user payment
 */
import { logger } from '../utils/logger';
import { IntegrationUnavailableError } from '../utils/integrations';
import { PiEnv } from '../utils/piEnv';
import { mainnetBlockedFor } from '../utils/piMainnet';
import { PI_EPSILON } from '../utils/piPricing';
import {
  ANNUAL_MULTIPLIER,
  FREE_STORAGE_LIMIT_BYTES,
  PRICING_V2_CUTOFF,
  resolveTierFromAmount,
  storageLimitForTier,
} from '../utils/constants';
import { isPaidPlanKey, PaidPlanKey, PLAN_ENTITLEMENT_TIER } from '../utils/pricingCatalog';
import { isQuoteExpired } from '../utils/piPricing';
import { expectedPiForTerm, validatePeggedPayment } from './peggedPayment';
import { PiPayment, getPayment, approvePayment, completePayment, cancelPayment } from './piPaymentService';
import { createPrismaPaymentStore } from './paymentStore';
import {
  FlowResult,
  LedgerRow,
  PaymentCaller,
  PaymentDeps,
  PaymentFlowError,
  PiClient,
} from './paymentTypes';

export type { FlowResult, PaymentDeps, PiClient, PaymentStore, LedgerRow } from './paymentTypes';
export { PaymentFlowError } from './paymentTypes';

const realPi: PiClient = { getPayment, approvePayment, completePayment, cancelPayment };

export function defaultPaymentDeps(env: NodeJS.ProcessEnv = process.env): PaymentDeps {
  return { pi: realPi, store: createPrismaPaymentStore(), env, now: () => new Date() };
}

interface PeggedMeta {
  quoteId: string;
  catalogKey?: string;
  months: 1 | 12;
}

interface Entitlement {
  tierName: string;
  storageLimit: number;
  months: number;
  quoteId?: string;
  expectedPi: number;
}

type ResolveResult = { ok: true; entitlement: Entitlement } | { ok: false; httpStatus: number; error: string };

function fail(httpStatus: number, error: string, extra: Record<string, unknown> = {}): FlowResult {
  return { httpStatus, body: { error, ...extra } };
}

function readPeggedMeta(metadata: Record<string, unknown> | undefined): PeggedMeta | null {
  const quoteId = typeof metadata?.quoteId === 'string' ? metadata.quoteId : null;
  if (!quoteId) return null;
  const rawKey =
    typeof metadata?.catalogKey === 'string'
      ? metadata.catalogKey
      : typeof metadata?.plan === 'string'
        ? metadata.plan
        : undefined;
  const months: 1 | 12 = metadata?.months === 12 || metadata?.months === '12' ? 12 : 1;
  return { quoteId, catalogKey: rawKey, months };
}

function quoteIdOf(payment: PiPayment): string | null {
  return readPeggedMeta(payment.metadata)?.quoteId ?? null;
}

/** Pi Network === mainnet, Pi Testnet === testnet. Missing network fails closed on mainnet. */
export function paymentNetworkMatches(network: string | undefined, env: PiEnv): boolean {
  const value = network?.trim();
  if (!value) return env === 'testnet';
  const normalized = value.toLowerCase();
  if (env === 'mainnet') return normalized === 'pi network' || normalized === 'mainnet';
  return normalized === 'pi testnet' || normalized === 'testnet';
}

/** True when the client sent an amount that is not the Platform amount. */
export function clientAmountConflicts(serverAmount: number, clientAmount: number | undefined): boolean {
  if (clientAmount === undefined) return false;
  if (!Number.isFinite(clientAmount)) return true;
  return Math.abs(clientAmount - serverAmount) > PI_EPSILON;
}

function amountsMatch(a: number, b: number): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= PI_EPSILON;
}

function allowLegacy(payment: PiPayment): boolean {
  if (!payment.created_at) return false;
  const createdAt = new Date(payment.created_at);
  return !Number.isNaN(createdAt.getTime()) && createdAt < PRICING_V2_CUTOFF;
}

function ledgerFrom(
  payment: PiPayment,
  callerId: string,
  env: PiEnv,
  status: LedgerRow['status'],
  reason: string | null,
  extra: Partial<LedgerRow> = {},
): LedgerRow {
  const txid = extra.txid !== undefined ? extra.txid : payment.transaction?.txid ?? null;
  return {
    paymentId: payment.identifier,
    userId: callerId,
    env,
    direction: payment.direction ?? 'user_to_app',
    amount: payment.amount,
    txid,
    txVerified: Boolean(payment.transaction?.verified || payment.status.transaction_verified),
    status,
    reason,
    tier: extra.tier ?? null,
    quoteId: extra.quoteId !== undefined ? extra.quoteId : quoteIdOf(payment),
    refundPaymentId: extra.refundPaymentId ?? null,
    refundTxid: extra.refundTxid ?? null,
  };
}

function blockedMainnet(env: PiEnv, processEnv: NodeJS.ProcessEnv): FlowResult | null {
  const blocked = mainnetBlockedFor(env, processEnv);
  if (!blocked) return null;
  return fail(503, `Mainnet payments are not enabled. ${blocked.blockedReasons.join(' ')}`, {
    integration: 'pi',
    piMainnet: blocked,
  });
}

async function loadOwnedPayment(
  deps: PaymentDeps,
  paymentId: string,
  env: PiEnv,
  caller: PaymentCaller,
): Promise<{ payment: PiPayment } | { result: FlowResult }> {
  const blocked = blockedMainnet(env, deps.env);
  if (blocked) return { result: blocked };
  let payment: PiPayment;
  try {
    payment = await deps.pi.getPayment(paymentId, env);
  } catch (err) {
    if (err instanceof IntegrationUnavailableError) {
      return { result: fail(503, err.message, { integration: err.integration }) };
    }
    throw err;
  }
  if (payment.user_uid !== caller.piUserId) {
    logger.warn('Payment ownership mismatch', { paymentId, payer: payment.user_uid });
    return { result: fail(403, 'This payment belongs to a different account.') };
  }
  const metaEnv = payment.metadata?.env;
  if (typeof metaEnv === 'string' && metaEnv !== env) {
    logger.warn('Payment env mismatch', { paymentId, requestEnv: env, metaEnv });
    return { result: fail(400, 'Payment environment mismatch.') };
  }
  if (!paymentNetworkMatches(payment.network, env)) {
    return { result: fail(400, 'Payment network does not match the requested Pi environment.') };
  }
  return { payment };
}

async function resolveEntitlement(
  deps: PaymentDeps,
  payment: PiPayment,
  caller: PaymentCaller,
  env: PiEnv,
  enforceExpiry: boolean,
): Promise<ResolveResult> {
  const peg = readPeggedMeta(payment.metadata);
  if (peg) {
    const quote = await deps.store.findQuote(peg.quoteId);
    if (!quote) return { ok: false, httpStatus: 400, error: 'Pricing quote not found. Please retry the upgrade.' };
    if (quote.userId !== caller.id) {
      return { ok: false, httpStatus: 403, error: 'This pricing quote belongs to a different account.' };
    }
    if (quote.env !== env) return { ok: false, httpStatus: 400, error: 'Payment environment mismatch.' };
    if (quote.paymentId && quote.paymentId !== payment.identifier) {
      return { ok: false, httpStatus: 409, error: 'This pricing quote was already used for another payment.' };
    }
    const reconcilable = quote.status === 'PAID' && quote.paymentId === payment.identifier && !enforceExpiry;
    if (quote.status !== 'PENDING' && !reconcilable) {
      return { ok: false, httpStatus: 409, error: 'This pricing quote is no longer valid. Please retry the upgrade.' };
    }
    if (enforceExpiry && isQuoteExpired(quote.expiresAt, deps.now())) {
      return { ok: false, httpStatus: 400, error: 'Pricing quote expired. Please retry the upgrade.' };
    }
    if (!isPaidPlanKey(quote.plan)) {
      return { ok: false, httpStatus: 400, error: 'Pricing quote references an unknown plan.' };
    }
    if (peg.catalogKey && peg.catalogKey !== quote.plan) {
      return { ok: false, httpStatus: 400, error: 'Payment plan does not match the pricing quote.' };
    }
    const termMultiplier = peg.months === 12 ? ANNUAL_MULTIPLIER : 1;
    const expectedPi = expectedPiForTerm(quote.quotedPiAmount, termMultiplier);
    const check = validatePeggedPayment({ quotedPiAmount: expectedPi, paidPiAmount: payment.amount });
    if (!check.ok) {
      logger.warn('Pegged payment amount mismatch', {
        paymentId: payment.identifier,
        quoteId: quote.id,
        expectedPi,
        paidAmount: payment.amount,
        reason: check.reason,
      });
      return { ok: false, httpStatus: 400, error: 'Paid Pi amount does not match the quoted price for this plan.' };
    }
    const tierName = PLAN_ENTITLEMENT_TIER[quote.plan as PaidPlanKey];
    return {
      ok: true,
      entitlement: {
        tierName,
        storageLimit: storageLimitForTier(tierName),
        months: peg.months,
        quoteId: quote.id,
        expectedPi,
      },
    };
  }

  const tierInfo = resolveTierFromAmount(payment.amount, { allowLegacy: allowLegacy(payment) });
  if (!tierInfo) {
    return { ok: false, httpStatus: 400, error: 'Payment amount does not match any subscription plan.' };
  }
  return {
    ok: true,
    entitlement: {
      tierName: tierInfo.tierName,
      storageLimit: tierInfo.storageLimit,
      months: tierInfo.months,
      expectedPi: payment.amount,
    },
  };
}

/**
 * A payment we will not honor. Unpaid payments are cancelled on Pi so the
 * payer is not stuck. A payment that already has a txid is NOT cancelled and
 * NOT completed — the Pi cannot be pulled back here, so it is marked
 * REFUND_REQUIRED for a later verified refund.
 */
async function rejectUnhonored(
  deps: PaymentDeps,
  payment: PiPayment,
  caller: PaymentCaller,
  env: PiEnv,
  error: string,
): Promise<FlowResult> {
  const moved = Boolean(payment.transaction?.txid) || payment.status.developer_completed;
  if (moved) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, caller.id, env, 'REFUND_REQUIRED', error),
    );
    return fail(400, error, { status: 'refund_required' });
  }
  if (!payment.status.cancelled && !payment.status.user_cancelled) {
    await deps.pi.cancelPayment(payment.identifier, env);
  }
  await deps.store.upsertLedger(ledgerFrom(payment, caller.id, env, 'CANCELLED', error, { txid: null }));
  return fail(400, error, { status: 'cancelled' });
}

async function syncTier(deps: PaymentDeps, userId: string): Promise<void> {
  const best = await deps.store.findBestActiveSubscription(userId, deps.now());
  if (!best) {
    await deps.store.setUserTier(userId, 'FREE', FREE_STORAGE_LIMIT_BYTES);
    return;
  }
  await deps.store.setUserTier(userId, best.tier, storageLimitForTier(best.tier));
}

function chainVerified(payment: PiPayment): boolean {
  return Boolean(payment.transaction?.verified || payment.status.transaction_verified);
}

async function grantVerified(
  deps: PaymentDeps,
  payment: PiPayment,
  txid: string,
  caller: PaymentCaller,
  env: PiEnv,
  entitlement: Entitlement,
): Promise<FlowResult> {
  if (payment.user_uid !== caller.piUserId) {
    return fail(403, 'This payment belongs to a different account.');
  }
  if (payment.transaction?.txid !== txid) {
    logger.error('Pi txid did not match the submitted transaction', {
      paymentId: payment.identifier,
      submitted: txid,
      reported: payment.transaction?.txid ?? null,
    });
    if (payment.status.developer_completed || payment.transaction?.txid) {
      await deps.store.upsertLedger(
        ledgerFrom(payment, caller.id, env, 'REFUND_REQUIRED', 'Transaction hash does not match the Pi payment.'),
      );
    }
    return fail(400, 'Transaction hash does not match the Pi payment.');
  }
  if (!chainVerified(payment)) {
    return fail(400, 'Payment could not be verified on-chain');
  }
  if (!amountsMatch(payment.amount, entitlement.expectedPi)) {
    logger.error('Completed Pi amount does not match the authorized price', {
      paymentId: payment.identifier,
      expectedPi: entitlement.expectedPi,
      completedAmount: payment.amount,
    });
    return rejectUnhonored(
      deps,
      payment,
      caller,
      env,
      'Payment amount inconsistency detected.',
    );
  }

  try {
    const subscription = await deps.store.grantEntitlement({
      userId: caller.id,
      tier: entitlement.tierName,
      storageLimit: entitlement.storageLimit,
      months: entitlement.months,
      txid,
      amount: payment.amount,
      env,
      quoteId: entitlement.quoteId,
      now: deps.now(),
      ledger: ledgerFrom(payment, caller.id, env, 'COMPLETED', null, {
        txid,
        tier: entitlement.tierName,
        quoteId: entitlement.quoteId ?? null,
      }),
    });
    return {
      httpStatus: 200,
      body: { success: true, subscription, tier: entitlement.tierName, idempotent: false },
    };
  } catch (err) {
    if (err instanceof PaymentFlowError) return { httpStatus: err.httpStatus, body: err.body };
    throw err;
  }
}

export async function approveServerPayment(
  input: { paymentId: string; env: PiEnv; caller: PaymentCaller },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const loaded = await loadOwnedPayment(deps, input.paymentId, input.env, input.caller);
  if ('result' in loaded) return loaded.result;
  let payment = loaded.payment;

  if (payment.status.cancelled || payment.status.user_cancelled) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'CANCELLED', 'Payment is cancelled.'),
    );
    return fail(409, 'Payment is cancelled.', { status: 'cancelled' });
  }
  if (payment.status.developer_completed) {
    return { httpStatus: 200, body: { success: true, status: 'already_completed', payment, idempotent: true } };
  }

  const resolved = await resolveEntitlement(deps, payment, input.caller, input.env, true);
  if (!resolved.ok) {
    if (resolved.httpStatus === 400) {
      return rejectUnhonored(deps, payment, input.caller, input.env, resolved.error);
    }
    return fail(resolved.httpStatus, resolved.error);
  }

  if (resolved.entitlement.quoteId) {
    const bound = await deps.store.bindQuote(resolved.entitlement.quoteId, payment.identifier);
    if (bound === 'conflict') {
      return fail(409, 'This pricing quote was already used for another payment.');
    }
  }

  let idempotent = false;
  if (!payment.status.developer_approved) {
    payment = await deps.pi.approvePayment(payment.identifier, input.env);
  } else {
    idempotent = true;
  }
  await deps.store.upsertLedger(
    ledgerFrom(payment, input.caller.id, input.env, 'APPROVED', null, {
      tier: resolved.entitlement.tierName,
      quoteId: resolved.entitlement.quoteId ?? null,
    }),
  );
  return { httpStatus: 200, body: { success: true, payment, idempotent } };
}

async function settle(
  deps: PaymentDeps,
  payment: PiPayment,
  input: { txid: string; env: PiEnv; caller: PaymentCaller; clientAmount?: number },
  mode: 'complete' | 'recover',
): Promise<FlowResult> {
  if (payment.status.cancelled || payment.status.user_cancelled) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'CANCELLED', 'Payment is cancelled.'),
    );
    if (mode === 'recover') return { httpStatus: 200, body: { status: 'cancelled' } };
    return fail(409, 'Payment is cancelled.', { status: 'cancelled' });
  }

  if (clientAmountConflicts(payment.amount, input.clientAmount)) {
    logger.warn('Client/server payment amount mismatch', {
      paymentId: payment.identifier,
      clientAmount: input.clientAmount,
      serverAmount: payment.amount,
    });
    return fail(400, 'Client payment amount does not match the Pi payment.');
  }

  const reportedTxid = payment.transaction?.txid;
  if (reportedTxid && reportedTxid !== input.txid) {
    return fail(400, 'Transaction hash does not match the Pi payment.');
  }

  const existing = await deps.store.findSubscriptionByTxid(input.txid);
  if (existing && existing.userId !== input.caller.id) {
    return fail(409, 'This transaction is already linked to another account.');
  }
  // Idempotency BEFORE quote-status checks. Pi retries completion after the
  // quote is already PAID; return the subscription created for this txid.
  if (existing && existing.userId === input.caller.id && reportedTxid === input.txid) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'COMPLETED', null, {
        txid: input.txid,
        tier: existing.tier,
      }),
    );
    return {
      httpStatus: 200,
      body: { success: true, subscription: existing, tier: existing.tier, idempotent: true },
    };
  }

  const resolved = await resolveEntitlement(deps, payment, input.caller, input.env, false);
  if (!resolved.ok) {
    if (resolved.httpStatus === 400) {
      return rejectUnhonored(deps, payment, input.caller, input.env, resolved.error);
    }
    return fail(resolved.httpStatus, resolved.error);
  }

  if (resolved.entitlement.quoteId) {
    const bound = await deps.store.bindQuote(resolved.entitlement.quoteId, payment.identifier);
    if (bound === 'conflict') {
      return fail(409, 'This pricing quote was already used for another payment.');
    }
  }

  let settled = payment;
  if (!payment.status.developer_completed) {
    await deps.pi.completePayment(payment.identifier, input.txid, input.env);
    settled = await deps.pi.getPayment(payment.identifier, input.env);
  }

  const granted = await grantVerified(deps, settled, input.txid, input.caller, input.env, resolved.entitlement);
  if (granted.httpStatus === 200 && existing) {
    return { httpStatus: 200, body: { ...granted.body, idempotent: true } };
  }
  return granted;
}

export async function completeServerPayment(
  input: { paymentId: string; txid: string; clientAmount?: number; env: PiEnv; caller: PaymentCaller },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const loaded = await loadOwnedPayment(deps, input.paymentId, input.env, input.caller);
  if ('result' in loaded) return loaded.result;
  return settle(deps, loaded.payment, input, 'complete');
}

export async function recoverIncompletePayment(
  input: { paymentId: string; env: PiEnv; caller: PaymentCaller },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const loaded = await loadOwnedPayment(deps, input.paymentId, input.env, input.caller);
  if ('result' in loaded) return loaded.result;
  let payment = loaded.payment;

  if (payment.status.cancelled || payment.status.user_cancelled) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'CANCELLED', 'Payment is cancelled.'),
    );
    return { httpStatus: 200, body: { status: 'cancelled' } };
  }

  if (payment.status.developer_completed && payment.transaction?.txid) {
    const result = await settle(
      deps,
      payment,
      { txid: payment.transaction.txid, env: input.env, caller: input.caller },
      'recover',
    );
    if (result.httpStatus !== 200) return result;
    return {
      httpStatus: 200,
      body: { status: 'already_completed', tier: result.body.tier },
    };
  }

  const resolved = await resolveEntitlement(deps, payment, input.caller, input.env, false);
  if (!resolved.ok) {
    if (resolved.httpStatus === 400) {
      const rejected = await rejectUnhonored(deps, payment, input.caller, input.env, resolved.error);
      if (rejected.body.status === 'cancelled') {
        return { httpStatus: 200, body: { status: 'cancelled', error: resolved.error } };
      }
      return rejected;
    }
    return fail(resolved.httpStatus, resolved.error);
  }

  if (!payment.status.developer_approved) {
    payment = await deps.pi.approvePayment(payment.identifier, input.env);
  }

  if (!payment.transaction?.txid) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'APPROVED', null, {
        tier: resolved.entitlement.tierName,
        quoteId: resolved.entitlement.quoteId ?? null,
      }),
    );
    return { httpStatus: 200, body: { status: 'pending' } };
  }

  const result = await settle(
    deps,
    payment,
    { txid: payment.transaction.txid, env: input.env, caller: input.caller },
    'recover',
  );
  if (result.httpStatus !== 200) return result;
  return {
    httpStatus: 200,
    body: { status: result.body.idempotent ? 'already_completed' : 'completed', tier: result.body.tier },
  };
}

export async function cancelServerPayment(
  input: { paymentId: string; env: PiEnv; caller: PaymentCaller },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const loaded = await loadOwnedPayment(deps, input.paymentId, input.env, input.caller);
  if ('result' in loaded) return loaded.result;
  const payment = loaded.payment;

  if (payment.status.cancelled || payment.status.user_cancelled) {
    await deps.store.upsertLedger(
      ledgerFrom(payment, input.caller.id, input.env, 'CANCELLED', 'Payment is cancelled.'),
    );
    return { httpStatus: 200, body: { status: 'cancelled', idempotent: true } };
  }

  if (payment.status.developer_completed || payment.transaction?.txid) {
    await deps.store.upsertLedger(
      ledgerFrom(
        payment,
        input.caller.id,
        input.env,
        'REFUND_REQUIRED',
        'Payment already reached the blockchain and cannot be cancelled.',
      ),
    );
    return fail(
      409,
      'Payment already reached the blockchain and cannot be cancelled. A refund must be verified separately.',
      { status: 'refund_required' },
    );
  }

  await deps.pi.cancelPayment(payment.identifier, input.env);
  await deps.store.upsertLedger(
    ledgerFrom(payment, input.caller.id, input.env, 'CANCELLED', 'Cancelled before the blockchain transaction.', {
      txid: null,
    }),
  );
  return { httpStatus: 200, body: { status: 'cancelled', idempotent: false } };
}

export async function requestRefund(
  input: { paymentId: string; env: PiEnv; caller: PaymentCaller },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const loaded = await loadOwnedPayment(deps, input.paymentId, input.env, input.caller);
  if ('result' in loaded) return loaded.result;
  const payment = loaded.payment;
  const existing = await deps.store.findLedger(payment.identifier);
  if (existing?.status === 'REFUNDED') {
    return {
      httpStatus: 200,
      body: {
        status: 'refunded',
        refundPaymentId: existing.refundPaymentId,
        refundTxid: existing.refundTxid,
        idempotent: true,
      },
    };
  }
  if (!payment.status.developer_completed || !payment.transaction?.txid || !chainVerified(payment)) {
    return fail(409, 'Only a verified completed payment can be marked for refund.');
  }
  await deps.store.upsertLedger(
    ledgerFrom(payment, input.caller.id, input.env, 'REFUND_REQUIRED', 'Refund requested. No Pi was sent by the server.'),
  );
  return {
    httpStatus: 200,
    body: {
      status: 'refund_required',
      paymentId: payment.identifier,
      amount: payment.amount,
      userUid: payment.user_uid,
      // The operator-created app-to-user payment must carry this metadata so
      // confirmRefund can bind it to this charge. This server does not send it.
      refundMetadata: { refundFor: payment.identifier },
      idempotent: existing?.status === 'REFUND_REQUIRED',
    },
  };
}

function refundPointsAt(refund: PiPayment, originalId: string): boolean {
  const meta = refund.metadata ?? {};
  return meta.refundFor === originalId || meta.originalPaymentId === originalId;
}

/**
 * Record a refund that was already submitted outside this process.
 * Verifies the app-to-user payment against the Pi API (direction, payer,
 * exact amount, metadata binding, verified txid) and then revokes the
 * local entitlement. Does not create a payment and does not sign a transaction.
 */
export async function confirmRefund(
  input: { originalPaymentId: string; refundPaymentId: string; env: PiEnv },
  deps: PaymentDeps = defaultPaymentDeps(),
): Promise<FlowResult> {
  const blocked = blockedMainnet(input.env, deps.env);
  if (blocked) return blocked;

  const original = await deps.pi.getPayment(input.originalPaymentId, input.env);
  const refund = await deps.pi.getPayment(input.refundPaymentId, input.env);

  if (original.direction === 'app_to_user') {
    return fail(400, 'The original payment is not a user-to-app charge.');
  }
  if (!paymentNetworkMatches(original.network, input.env) || !paymentNetworkMatches(refund.network, input.env)) {
    return fail(400, 'Payment network does not match the requested Pi environment.');
  }
  if (refund.direction !== 'app_to_user') {
    return fail(400, 'Refund payment must be an app-to-user Pi payment.');
  }
  if (refund.user_uid !== original.user_uid) {
    return fail(400, 'Refund recipient does not match the original payer.');
  }
  if (!amountsMatch(refund.amount, original.amount)) {
    return fail(400, 'Refund amount does not match the original payment.');
  }
  if (refund.status.cancelled || refund.status.user_cancelled) {
    return fail(400, 'Refund payment is cancelled.');
  }
  if (!refund.transaction?.txid || !chainVerified(refund)) {
    return fail(400, 'Refund transaction is not verified on-chain.');
  }
  if (!refundPointsAt(refund, original.identifier)) {
    return fail(400, 'Refund metadata does not reference the original payment.');
  }
  if (!original.transaction?.txid) {
    return fail(400, 'Original payment has no transaction to refund.');
  }

  const user = await deps.store.findUserByPiUserId(original.user_uid);
  if (!user) return fail(404, 'Payer account was not found.');

  const existing = await deps.store.findLedger(original.identifier);
  if (existing?.status === 'REFUNDED' && existing.refundPaymentId === refund.identifier) {
    return {
      httpStatus: 200,
      body: { status: 'refunded', refundTxid: existing.refundTxid, idempotent: true },
    };
  }
  if (existing?.status === 'REFUNDED') {
    return fail(409, 'This payment was already refunded by a different transaction.');
  }

  await deps.store.upsertLedger({
    paymentId: original.identifier,
    userId: user.id,
    env: input.env,
    direction: original.direction ?? 'user_to_app',
    amount: original.amount,
    txid: original.transaction.txid,
    txVerified: chainVerified(original),
    status: 'REFUNDED',
    reason: 'Verified app-to-user refund.',
    tier: existing?.tier ?? null,
    quoteId: existing?.quoteId ?? quoteIdOf(original),
    refundPaymentId: refund.identifier,
    refundTxid: refund.transaction.txid,
  });
  await deps.store.cancelSubscriptionByTxid(original.transaction.txid);
  await syncTier(deps, user.id);

  return {
    httpStatus: 200,
    body: { status: 'refunded', refundTxid: refund.transaction.txid, idempotent: false },
  };
}
