/**
 * Prisma adapter for the payment ledger, quotes, and subscription grants.
 * Entitlement + quote-paid + ledger write for a successful completion happen
 * in one transaction so a crash cannot leave Pi charged and the tier ungranted,
 * or the quote marked paid without a subscription row.
 */
import { prisma } from '../utils/prismaClient';
import {
  PaymentFlowError,
  PaymentStore,
  LedgerRow,
  SubscriptionRow,
  QuoteRow,
} from './paymentTypes';

function mapQuote(q: {
  id: string;
  userId: string;
  plan: string;
  env: string;
  status: string;
  paymentId: string | null;
  txid: string | null;
  quotedPiAmount: { toString(): string } | number;
  expiresAt: Date;
}): QuoteRow {
  return {
    id: q.id,
    userId: q.userId,
    plan: q.plan,
    env: q.env,
    status: q.status,
    paymentId: q.paymentId,
    txid: q.txid,
    quotedPiAmount: Number(q.quotedPiAmount),
    expiresAt: q.expiresAt,
  };
}

function mapSub(s: {
  id: string;
  userId: string;
  tier: string;
  piTxId: string | null;
  amount: { toString(): string } | number;
  status: string;
  env: string;
  periodStart: Date;
  periodEnd: Date;
}): SubscriptionRow {
  return {
    id: s.id,
    userId: s.userId,
    tier: s.tier,
    piTxId: s.piTxId,
    amount: Number(s.amount),
    status: s.status,
    env: s.env,
    periodStart: s.periodStart,
    periodEnd: s.periodEnd,
  };
}

function ledgerData(row: LedgerRow) {
  return {
    userId: row.userId,
    env: row.env,
    direction: row.direction,
    amount: row.amount,
    txid: row.txid,
    txVerified: row.txVerified,
    status: row.status,
    reason: row.reason,
    tier: row.tier,
    quoteId: row.quoteId,
    refundPaymentId: row.refundPaymentId,
    refundTxid: row.refundTxid,
  };
}

export function createPrismaPaymentStore(): PaymentStore {
  return {
    async findQuote(id) {
      const quote = await prisma.paymentQuote.findUnique({ where: { id } });
      return quote ? mapQuote(quote) : null;
    },

    async bindQuote(id, paymentId) {
      const bound = await prisma.paymentQuote.updateMany({
        where: { id, paymentId: null },
        data: { paymentId },
      });
      if (bound.count === 1) return 'bound';
      const fresh = await prisma.paymentQuote.findUnique({ where: { id } });
      if (fresh?.paymentId === paymentId) return 'same';
      return 'conflict';
    },

    async findSubscriptionByTxid(txid) {
      const sub = await prisma.subscription.findUnique({ where: { piTxId: txid } });
      return sub ? mapSub(sub) : null;
    },

    async grantEntitlement(input) {
      try {
        return await prisma.$transaction(async (tx) => {
          const existing = await tx.subscription.findUnique({ where: { piTxId: input.txid } });
          if (existing) {
            if (existing.userId !== input.userId) {
              throw new PaymentFlowError(409, 'This transaction is already linked to another account.');
            }
            await tx.piPaymentLedger.upsert({
              where: { paymentId: input.ledger.paymentId },
              create: { paymentId: input.ledger.paymentId, ...ledgerData(input.ledger) },
              update: ledgerData(input.ledger),
            });
            return mapSub(existing);
          }

          const periodEnd = new Date(input.now);
          periodEnd.setMonth(periodEnd.getMonth() + input.months);
          const sub = await tx.subscription.create({
            data: {
              userId: input.userId,
              tier: input.tier,
              piTxId: input.txid,
              amount: input.amount,
              currency: 'Pi',
              status: 'active',
              env: input.env,
              periodStart: input.now,
              periodEnd,
            },
          });
          await tx.user.update({
            where: { id: input.userId },
            data: { tier: input.tier, storageLimit: BigInt(input.storageLimit) },
          });
          if (input.quoteId) {
            await tx.paymentQuote.update({
              where: { id: input.quoteId },
              data: { status: 'PAID', txid: input.txid },
            });
          }
          await tx.piPaymentLedger.upsert({
            where: { paymentId: input.ledger.paymentId },
            create: { paymentId: input.ledger.paymentId, ...ledgerData(input.ledger) },
            update: ledgerData(input.ledger),
          });
          return mapSub(sub);
        });
      } catch (err) {
        if (err instanceof PaymentFlowError) throw err;
        throw err;
      }
    },

    async upsertLedger(row) {
      await prisma.piPaymentLedger.upsert({
        where: { paymentId: row.paymentId },
        create: { paymentId: row.paymentId, ...ledgerData(row) },
        update: ledgerData(row),
      });
    },

    async findLedger(paymentId) {
      const row = await prisma.piPaymentLedger.findUnique({ where: { paymentId } });
      if (!row) return null;
      return {
        paymentId: row.paymentId,
        userId: row.userId,
        env: row.env,
        direction: row.direction,
        amount: Number(row.amount),
        txid: row.txid,
        txVerified: row.txVerified,
        status: row.status as LedgerRow['status'],
        reason: row.reason,
        tier: row.tier,
        quoteId: row.quoteId,
        refundPaymentId: row.refundPaymentId,
        refundTxid: row.refundTxid,
      };
    },

    async findUserByPiUserId(piUserId) {
      const user = await prisma.user.findUnique({ where: { piUserId } });
      if (!user) return null;
      return { id: user.id, piUserId: user.piUserId, tier: user.tier };
    },

    async cancelSubscriptionByTxid(txid) {
      await prisma.subscription.updateMany({
        where: { piTxId: txid, status: 'active' },
        data: { status: 'cancelled' },
      });
    },

    async findBestActiveSubscription(userId, now) {
      const sub = await prisma.subscription.findFirst({
        where: { userId, status: 'active', periodEnd: { gte: now } },
        orderBy: { periodEnd: 'desc' },
      });
      return sub ? mapSub(sub) : null;
    },

    async setUserTier(userId, tier, storageLimit) {
      await prisma.user.update({
        where: { id: userId },
        data: { tier, storageLimit: BigInt(storageLimit) },
      });
    },
  };
}
