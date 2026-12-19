/**
 * Optional PiPeg billing/checkout adapter.
 *
 * When PIPEG_API_URL and PIPEG_API_KEY are both set, Cherri creates a hosted
 * checkout session through PiPeg. When either value is missing, callers get a
 * clean fallback to the existing Pi Wallet flow. This module never invents a
 * session or a price.
 */

import axios from 'axios';
import { logger } from '../../utils/logger';

export interface PiPegCheckoutInput {
  quoteId: string;
  plan: string;
  amountPi: string;
  env: 'testnet' | 'mainnet';
  userId: string;
}

export type PiPegCheckoutResult =
  | {
      configured: false;
      provider: 'pi-wallet';
      fallback: true;
    }
  | {
      configured: true;
      provider: 'pipeg';
      fallback: false;
      checkoutId: string;
      checkoutUrl: string;
      expiresAt: string | null;
    };

const REQUEST_TIMEOUT_MS = 8000;

export function piPegConfig(): { apiUrl: string; apiKey: string } | null {
  const apiUrl = (process.env.PIPEG_API_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.PIPEG_API_KEY ?? '').trim();
  if (!apiUrl || !apiKey) return null;
  if (!/^https?:\/\//i.test(apiUrl)) return null;
  return { apiUrl, apiKey };
}

export function isPiPegConfigured(): boolean {
  return piPegConfig() !== null;
}

function readCheckoutPayload(data: unknown): { checkoutId: string; checkoutUrl: string; expiresAt: string | null } {
  const body = data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  const nested = body.data && typeof body.data === 'object' ? (body.data as Record<string, unknown>) : body;
  const checkoutId = nested.checkoutId ?? nested.id ?? nested.sessionId;
  const checkoutUrl = nested.checkoutUrl ?? nested.url ?? nested.redirectUrl;
  const expiresAt = nested.expiresAt ?? nested.expires_at ?? null;
  if (typeof checkoutId !== 'string' || !checkoutId.trim()) {
    throw new Error('PiPeg checkout response is missing a checkout id.');
  }
  if (typeof checkoutUrl !== 'string' || !/^https?:\/\//i.test(checkoutUrl)) {
    throw new Error('PiPeg checkout response is missing a checkout URL.');
  }
  return {
    checkoutId: checkoutId.trim(),
    checkoutUrl: checkoutUrl.trim(),
    expiresAt: typeof expiresAt === 'string' ? expiresAt : null,
  };
}

export async function createPiPegCheckout(input: PiPegCheckoutInput): Promise<PiPegCheckoutResult> {
  const config = piPegConfig();
  if (!config) {
    return { configured: false, provider: 'pi-wallet', fallback: true };
  }

  try {
    const response = await axios.post(
      `${config.apiUrl}/v1/checkout/sessions`,
      {
        quoteId: input.quoteId,
        plan: input.plan,
        amountPi: input.amountPi,
        env: input.env,
        userId: input.userId,
      },
      {
        timeout: REQUEST_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        validateStatus: (status) => status >= 200 && status < 300,
      },
    );
    const session = readCheckoutPayload(response.data);
    return {
      configured: true,
      provider: 'pipeg',
      fallback: false,
      ...session,
    };
  } catch (err) {
    logger.error('PiPeg checkout session failed', {
      error: err instanceof Error ? err.message : err,
    });
    throw err;
  }
}
