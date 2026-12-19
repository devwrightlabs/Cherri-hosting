/**
 * Managed Pi Payment Proxy
 *
 * Hosted Pi apps call Cherri to approve/complete U2A payments. Cherri:
 *   1. verifies the per-project proxy key
 *   2. loads the payment from Pi Platform using the project's encrypted API key
 *   3. enforces the project's server-side price/order policy
 *   4. records an idempotent ledger entry
 *   5. forwards approve/complete to Pi Platform
 *
 * The Pi API key never leaves the server.
 */

import { hashProxyKey, proxyKeyMatches } from './projectSecrets';

export { hashProxyKey };

export class PaymentProxyError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'PaymentProxyError';
    this.status = status;
  }
}

export interface PaymentPolicy {
  allowedAmounts?: number[] | null;
  maxAmount?: number | null;
  requiredMemoPrefix?: string | null;
}

export interface ProxyProjectRecord {
  id: string;
  piProxyKeyHash: string | null;
  piApiKeyEncrypted: string | null;
  paymentPolicy: PaymentPolicy | null;
}

export interface ProxyLedgerEntry {
  projectId: string;
  paymentId: string;
  amount: number;
  memo: string;
  status: 'APPROVED' | 'COMPLETED' | 'FAILED';
  txid: string | null;
}

export interface PiPaymentSnapshot {
  identifier: string;
  user_uid: string;
  amount: number;
  memo: string;
  metadata: Record<string, unknown>;
  status: {
    developer_approved: boolean;
    transaction_verified: boolean;
    developer_completed: boolean;
    cancelled: boolean;
    user_cancelled: boolean;
  };
  transaction: {
    txid: string;
    verified: boolean;
    _link: string;
  } | null;
}

export interface PaymentProxyDeps {
  loadProject(id: string): Promise<ProxyProjectRecord | null>;
  decryptApiKey(encrypted: string): string;
  getLedger(projectId: string, paymentId: string): Promise<ProxyLedgerEntry | null>;
  upsertLedger(entry: ProxyLedgerEntry): Promise<ProxyLedgerEntry>;
  pi: {
    getPayment(paymentId: string, apiKey: string): Promise<PiPaymentSnapshot>;
    approvePayment(paymentId: string, apiKey: string): Promise<PiPaymentSnapshot>;
    completePayment(paymentId: string, txid: string, apiKey: string): Promise<PiPaymentSnapshot>;
  };
}

export interface ApproveResult {
  status: 'approved';
  paymentId: string;
  amount: number;
  memo: string;
  idempotent: boolean;
}

export interface CompleteResult {
  status: 'completed';
  paymentId: string;
  txid: string;
  idempotent: boolean;
}

function amountsEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 1e-7;
}

export function assertPaymentPolicy(payment: PiPaymentSnapshot, policy: PaymentPolicy | null): void {
  if (!policy) {
    throw new PaymentProxyError(
      409,
      'This project has no payment policy configured. Set allowed amounts or a max amount before approving payments.',
    );
  }
  const allowed = policy.allowedAmounts?.filter((n) => Number.isFinite(n)) ?? [];
  if (allowed.length > 0 && !allowed.some((n) => amountsEqual(n, payment.amount))) {
    throw new PaymentProxyError(400, 'Payment amount does not match this project\'s price policy.');
  }
  if (typeof policy.maxAmount === 'number' && payment.amount - policy.maxAmount > 1e-7) {
    throw new PaymentProxyError(400, 'Payment amount exceeds this project\'s maximum.');
  }
  const prefix = policy.requiredMemoPrefix?.trim();
  if (prefix && !(payment.memo ?? '').startsWith(prefix)) {
    throw new PaymentProxyError(400, 'Payment memo does not match this project\'s order policy.');
  }
}

async function authorize(
  deps: PaymentProxyDeps,
  projectId: string,
  proxyKey: string,
): Promise<{ project: ProxyProjectRecord; apiKey: string }> {
  if (!proxyKey) {
    throw new PaymentProxyError(401, 'Project proxy key is required.');
  }
  const project = await deps.loadProject(projectId);
  if (!project || !project.piProxyKeyHash || !project.piApiKeyEncrypted) {
    throw new PaymentProxyError(404, 'Payment proxy is not enabled for this project.');
  }
  if (!proxyKeyMatches(proxyKey, project.piProxyKeyHash)) {
    throw new PaymentProxyError(401, 'Invalid project proxy key.');
  }
  let apiKey: string;
  try {
    apiKey = deps.decryptApiKey(project.piApiKeyEncrypted);
  } catch {
    throw new PaymentProxyError(503, 'Project Pi API key could not be unlocked.');
  }
  if (!apiKey) {
    throw new PaymentProxyError(503, 'Project Pi API key is not configured.');
  }
  return { project, apiKey };
}

export async function approveProjectPayment(
  deps: PaymentProxyDeps,
  input: { projectId: string; proxyKey: string; paymentId: string },
): Promise<ApproveResult> {
  const paymentId = (input.paymentId ?? '').trim();
  if (!paymentId) throw new PaymentProxyError(400, 'paymentId is required.');

  const { project, apiKey } = await authorize(deps, input.projectId, input.proxyKey);

  const existing = await deps.getLedger(project.id, paymentId);
  if (existing && (existing.status === 'APPROVED' || existing.status === 'COMPLETED')) {
    return {
      status: 'approved',
      paymentId,
      amount: existing.amount,
      memo: existing.memo,
      idempotent: true,
    };
  }

  const payment = await deps.pi.getPayment(paymentId, apiKey);
  if (payment.status.cancelled || payment.status.user_cancelled) {
    throw new PaymentProxyError(400, 'This payment was cancelled.');
  }
  assertPaymentPolicy(payment, project.paymentPolicy);

  if (!payment.status.developer_approved) {
    await deps.pi.approvePayment(paymentId, apiKey);
  }

  await deps.upsertLedger({
    projectId: project.id,
    paymentId,
    amount: payment.amount,
    memo: payment.memo ?? '',
    status: payment.status.developer_completed ? 'COMPLETED' : 'APPROVED',
    txid: payment.transaction?.txid ?? null,
  });

  return {
    status: 'approved',
    paymentId,
    amount: payment.amount,
    memo: payment.memo ?? '',
    idempotent: Boolean(payment.status.developer_approved && existing),
  };
}

export async function completeProjectPayment(
  deps: PaymentProxyDeps,
  input: { projectId: string; proxyKey: string; paymentId: string; txid: string },
): Promise<CompleteResult> {
  const paymentId = (input.paymentId ?? '').trim();
  const txid = (input.txid ?? '').trim();
  if (!paymentId) throw new PaymentProxyError(400, 'paymentId is required.');
  if (!txid) throw new PaymentProxyError(400, 'txid is required.');

  const { project, apiKey } = await authorize(deps, input.projectId, input.proxyKey);

  const existing = await deps.getLedger(project.id, paymentId);
  if (existing?.status === 'COMPLETED' && existing.txid === txid) {
    return { status: 'completed', paymentId, txid, idempotent: true };
  }

  const payment = await deps.pi.getPayment(paymentId, apiKey);
  if (payment.status.cancelled || payment.status.user_cancelled) {
    throw new PaymentProxyError(400, 'This payment was cancelled.');
  }
  if (!payment.transaction?.txid) {
    throw new PaymentProxyError(400, 'Payment has no on-chain transaction yet.');
  }
  if (payment.transaction.txid !== txid) {
    throw new PaymentProxyError(400, 'txid does not match the Pi payment transaction.');
  }

  if (payment.status.developer_completed) {
    await deps.upsertLedger({
      projectId: project.id,
      paymentId,
      amount: payment.amount,
      memo: payment.memo ?? '',
      status: 'COMPLETED',
      txid,
    });
    return { status: 'completed', paymentId, txid, idempotent: true };
  }

  await deps.pi.completePayment(paymentId, txid, apiKey);
  await deps.upsertLedger({
    projectId: project.id,
    paymentId,
    amount: payment.amount,
    memo: payment.memo ?? '',
    status: 'COMPLETED',
    txid,
  });

  return { status: 'completed', paymentId, txid, idempotent: false };
}
