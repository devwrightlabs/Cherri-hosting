/**
 * Customer refund requests.
 *
 * Cherri does not push Pi back automatically. A request opens an in-app
 * support ticket (the only operator queue) with the signed-in user's plan
 * and the latest subscription payment reference, plus the reason they wrote.
 * Cancellation is a separate action (POST /api/subscriptions/cancel) and does
 * not itself return Pi.
 */
import { prisma } from '../utils/prismaClient';
import { createTicket, SupportTicketValidationError } from './supportTicketService';

const MIN_REASON = 10;
const MAX_REASON = 4000;

/** Reject a missing or too-short refund reason before a ticket is opened. */
export function parseRefundReason(input: unknown): string {
  if (typeof input !== 'string') {
    throw new SupportTicketValidationError(
      'Describe the refund in at least 10 characters (what you paid, and the Pi transaction id if you have it).',
    );
  }
  const reason = input.trim();
  if (reason.length < MIN_REASON || reason.length > MAX_REASON) {
    throw new SupportTicketValidationError(
      'Describe the refund in at least 10 characters (what you paid, and the Pi transaction id if you have it).',
    );
  }
  return reason;
}

export const REFUND_TICKET_SUBJECT = 'Refund request';

export interface RefundSubscriptionRef {
  id: string;
  amount: string;
  currency: string;
  piTxId: string | null;
  status: string;
  periodStart: Date;
  periodEnd: Date;
}

export function buildRefundTicketBody(input: {
  username: string;
  tier: string;
  reason: string;
  subscription: RefundSubscriptionRef | null;
}): string {
  const lines = [
    'Refund request',
    `Pi username: ${input.username}`,
    `Current plan: ${input.tier}`,
  ];
  if (input.subscription) {
    const sub = input.subscription;
    lines.push(
      `Subscription: ${sub.id}`,
      `Status: ${sub.status}`,
      `Amount recorded: ${sub.amount} ${sub.currency}`,
      `Pi transaction: ${sub.piTxId ?? 'not on file'}`,
      `Period: ${sub.periodStart.toISOString()} – ${sub.periodEnd.toISOString()}`,
    );
  } else {
    lines.push('Subscription: none on file');
  }
  lines.push('', 'What the customer reported:', input.reason);
  return lines.join('\n');
}

export async function requestRefund(userId: string, reason: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, tier: true },
  });
  if (!user) {
    throw new Error('User not found');
  }

  const subscription = await prisma.subscription.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
  });

  const ref: RefundSubscriptionRef | null = subscription
    ? {
        id: subscription.id,
        amount: subscription.amount.toString(),
        currency: subscription.currency,
        piTxId: subscription.piTxId,
        status: subscription.status,
        periodStart: subscription.periodStart,
        periodEnd: subscription.periodEnd,
      }
    : null;

  const ticket = await createTicket(
    userId,
    REFUND_TICKET_SUBJECT,
    buildRefundTicketBody({
      username: user.username,
      tier: user.tier,
      reason,
      subscription: ref,
    }),
  );

  return { ticket, subscription: ref };
}
