/**
 * Record and read real organic-usage events for the .pi readiness scorecard.
 * Nothing in this module invents visits, sign-ins, or transactions.
 */

import { prisma } from '../../utils/prismaClient';
import type { OrganicEvent, OrganicKind } from './readinessScorecard';
import { exchangeAccessToken } from '../appStudioAuth';

export function isPiBrowserUserAgent(ua: string | undefined): boolean {
  if (!ua) return false;
  return /PiBrowser|Pi Browser/i.test(ua);
}

export async function recordOrganicEvent(
  projectId: string,
  kind: OrganicKind,
  source: string,
): Promise<void> {
  await prisma.piOrganicEvent.create({
    data: { projectId, kind, source },
  });
}

export async function listOrganicEvents(projectId: string, since: Date): Promise<OrganicEvent[]> {
  const rows = await prisma.piOrganicEvent.findMany({
    where: { projectId, occurredAt: { gte: since } },
    select: { kind: true, occurredAt: true },
    orderBy: { occurredAt: 'asc' },
  });
  return rows
    .filter((r): r is { kind: OrganicKind; occurredAt: Date } =>
      r.kind === 'VISIT' || r.kind === 'AUTH' || r.kind === 'TRANSACTION',
    )
    .map((r) => ({ kind: r.kind, occurredAt: r.occurredAt }));
}

/**
 * Verify a Pi access token with Pi Platform GET /v2/me.
 * Returns true only when Pi confirms the identity.
 */
export async function verifyPiAccessToken(accessToken: string): Promise<boolean> {
  try {
    const verified = await exchangeAccessToken(accessToken);
    return typeof verified.user?.uid === 'string' && verified.user.uid.length > 0;
  } catch {
    return false;
  }
}
