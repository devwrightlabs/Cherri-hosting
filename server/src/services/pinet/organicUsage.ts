/**
 * Record and read real organic-usage events for the .pi readiness scorecard.
 * Nothing in this module invents visits, sign-ins, or transactions.
 */

import axios from 'axios';
import { prisma } from '../../utils/prismaClient';
import type { OrganicEvent, OrganicKind } from './readinessScorecard';

const APP_STUDIO_LOGIN_URL =
  'https://backend.appstudio-u7cm9zhmha0ruwv8.piappengine.com/pi/auth/v1/login';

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
 * Verify a Pi access token through App Studio's login exchange.
 * Returns true only when App Studio confirms the identity.
 */
export async function verifyPiAccessToken(accessToken: string): Promise<boolean> {
  try {
    const response = await axios.post(
      APP_STUDIO_LOGIN_URL,
      { accessToken },
      { timeout: 10000, headers: { 'Content-Type': 'application/json' } },
    );
    const uid = (response.data as { user?: { uid?: string } })?.user?.uid;
    return typeof uid === 'string' && uid.length > 0;
  } catch {
    return false;
  }
}
