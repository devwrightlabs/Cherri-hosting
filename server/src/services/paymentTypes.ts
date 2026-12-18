/**
 * Shared payment-flow types. Kept out of the Prisma adapter and the flow
 * module so neither imports the other at type-definition time.
 */
import { PiEnv } from '../utils/piEnv';
import { PiPayment } from './piPaymentService';

export type LedgerStatus = 'APPROVED' | 'COMPLETED' | 'CANCELLED' | 'REFUND_REQUIRED' | 'REFUNDED';

export class PaymentFlowError extends Error {
  readonly httpStatus: number;
  readonly body: Record<string, unknown>;
  constructor(httpStatus: number, error: string, extra: Record<string, unknown> = {}) {
    super(error);
    this.name = 'PaymentFlowError';
    this.httpStatus = httpStatus;
    this.body = { error, ...extra };
  }
}

export interface FlowResult {
  httpStatus: number;
  body: Record<string, unknown>;
}

export interface PaymentCaller {
  id: string;
  piUserId: string;
}

export interface QuoteRow {
  id: string;
  userId: string;
  plan: string;
  env: string;
  status: string;
  paymentId: string | null;
  txid: string | null;
  quotedPiAmount: number;
  expiresAt: Date;
}

export interface SubscriptionRow {
  id: string;
  userId: string;
  tier: string;
  piTxId: string | null;
  amount: number;
  status: string;
  env: string;
  periodStart: Date;
  periodEnd: Date;
}

export interface LedgerRow {
  paymentId: string;
  userId: string;
  env: string;
  direction: string;
  amount: number;
  txid: string | null;
  txVerified: boolean;
  status: LedgerStatus;
  reason: string | null;
  tier: string | null;
  quoteId: string | null;
  refundPaymentId: string | null;
  refundTxid: string | null;
}

export interface StoredUser {
  id: string;
  piUserId: string;
  tier: string;
}

export interface GrantInput {
  userId: string;
  tier: string;
  storageLimit: number;
  months: number;
  txid: string;
  amount: number;
  env: string;
  quoteId?: string;
  now: Date;
  ledger: LedgerRow;
}

export interface PaymentStore {
  findQuote(id: string): Promise<QuoteRow | null>;
  bindQuote(id: string, paymentId: string): Promise<'bound' | 'same' | 'conflict'>;
  findSubscriptionByTxid(txid: string): Promise<SubscriptionRow | null>;
  grantEntitlement(input: GrantInput): Promise<SubscriptionRow>;
  upsertLedger(row: LedgerRow): Promise<void>;
  findLedger(paymentId: string): Promise<LedgerRow | null>;
  findUserByPiUserId(piUserId: string): Promise<StoredUser | null>;
  cancelSubscriptionByTxid(txid: string): Promise<void>;
  findBestActiveSubscription(userId: string, now: Date): Promise<SubscriptionRow | null>;
  setUserTier(userId: string, tier: string, storageLimit: number): Promise<void>;
}

export interface PiClient {
  getPayment(paymentId: string, env: PiEnv): Promise<PiPayment>;
  approvePayment(paymentId: string, env: PiEnv): Promise<PiPayment>;
  completePayment(paymentId: string, txid: string, env: PiEnv): Promise<PiPayment>;
  cancelPayment(paymentId: string, env: PiEnv): Promise<PiPayment>;
}

export interface PaymentDeps {
  pi: PiClient;
  store: PaymentStore;
  env: NodeJS.ProcessEnv;
  now: () => Date;
}
