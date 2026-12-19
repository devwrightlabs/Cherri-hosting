/**
 * Production wiring for the managed Pi payment proxy: Prisma ledger +
 * Pi Platform HTTP calls using the project's decrypted API key.
 */

import axios from 'axios';
import { prisma } from '../../utils/prismaClient';
import { decryptProjectApiKey } from './projectSecrets';
import type {
  PaymentPolicy,
  PaymentProxyDeps,
  PiPaymentSnapshot,
  ProxyLedgerEntry,
} from './paymentProxy';

const PI_API_BASE = 'https://api.minepi.com/v2';

function headers(apiKey: string): Record<string, string> {
  return {
    Authorization: `Key ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

function parsePolicy(raw: string | null): PaymentPolicy | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PaymentPolicy;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function createLivePaymentProxyDeps(): PaymentProxyDeps {
  return {
    async loadProject(id) {
      const project = await prisma.project.findUnique({
        where: { id },
        select: {
          id: true,
          piProxyKeyHash: true,
          piApiKeyEncrypted: true,
          piPaymentPolicyJson: true,
          lifecycleStatus: true,
        },
      });
      if (!project || project.lifecycleStatus !== 'ACTIVE') return null;
      return {
        id: project.id,
        piProxyKeyHash: project.piProxyKeyHash,
        piApiKeyEncrypted: project.piApiKeyEncrypted,
        paymentPolicy: parsePolicy(project.piPaymentPolicyJson),
      };
    },
    decryptApiKey: decryptProjectApiKey,
    async getLedger(projectId, paymentId) {
      const row = await prisma.piProxyPayment.findUnique({
        where: { projectId_paymentId: { projectId, paymentId } },
      });
      if (!row) return null;
      return {
        projectId: row.projectId,
        paymentId: row.paymentId,
        amount: Number(row.amount),
        memo: row.memo,
        status: row.status as ProxyLedgerEntry['status'],
        txid: row.txid,
      };
    },
    async upsertLedger(entry) {
      const row = await prisma.piProxyPayment.upsert({
        where: {
          projectId_paymentId: { projectId: entry.projectId, paymentId: entry.paymentId },
        },
        create: {
          projectId: entry.projectId,
          paymentId: entry.paymentId,
          amount: entry.amount,
          memo: entry.memo,
          status: entry.status,
          txid: entry.txid,
        },
        update: {
          amount: entry.amount,
          memo: entry.memo,
          status: entry.status,
          txid: entry.txid,
        },
      });
      return {
        projectId: row.projectId,
        paymentId: row.paymentId,
        amount: Number(row.amount),
        memo: row.memo,
        status: row.status as ProxyLedgerEntry['status'],
        txid: row.txid,
      };
    },
    pi: {
      async getPayment(paymentId, apiKey) {
        const response = await axios.get<PiPaymentSnapshot>(
          `${PI_API_BASE}/payments/${encodeURIComponent(paymentId)}`,
          { headers: headers(apiKey), timeout: 10000 },
        );
        return response.data;
      },
      async approvePayment(paymentId, apiKey) {
        const response = await axios.post<PiPaymentSnapshot>(
          `${PI_API_BASE}/payments/${encodeURIComponent(paymentId)}/approve`,
          {},
          { headers: headers(apiKey), timeout: 10000 },
        );
        return response.data;
      },
      async completePayment(paymentId, txid, apiKey) {
        const response = await axios.post<PiPaymentSnapshot>(
          `${PI_API_BASE}/payments/${encodeURIComponent(paymentId)}/complete`,
          { txid },
          { headers: headers(apiKey), timeout: 10000 },
        );
        return response.data;
      },
    },
  };
}
