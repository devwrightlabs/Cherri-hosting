/**
 * Customer refund requests open an in-app support ticket. They never move Pi.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';

import {
  REFUND_TICKET_SUBJECT,
  buildRefundTicketBody,
  parseRefundReason,
  requestRefund,
} from '../services/refundRequestService';
import { SupportTicketValidationError } from '../services/supportTicketService';
import { billingRouter } from '../routes/billing';
import { prisma } from '../utils/prismaClient';

const HAS_DB = Boolean(process.env.DATABASE_URL);

function listen(app: express.Express): Promise<{ server: http.Server; url: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

test('parseRefundReason rejects missing or short reasons', () => {
  assert.throws(() => parseRefundReason(undefined), SupportTicketValidationError);
  assert.throws(() => parseRefundReason('too short'), SupportTicketValidationError);
  assert.equal(parseRefundReason('  Payment never activated my plan.  '), 'Payment never activated my plan.');
});

test('buildRefundTicketBody records the plan and payment reference without moving Pi', () => {
  const body = buildRefundTicketBody({
    username: 'pioneer',
    tier: 'PREMIUM',
    reason: 'The plan never activated after checkout.',
    subscription: {
      id: 'sub-1',
      amount: '12.34000000',
      currency: 'PI',
      piTxId: 'txid-1',
      status: 'active',
      periodStart: new Date('2026-12-01T00:00:00.000Z'),
      periodEnd: new Date('2027-01-01T00:00:00.000Z'),
    },
  });
  assert.match(body, /Pi username: pioneer/);
  assert.match(body, /Amount recorded: 12.34000000 PI/);
  assert.match(body, /Pi transaction: txid-1/);
  assert.match(body, /The plan never activated after checkout/);
});

test('POST /api/billing/refund-requests requires a Pi session', async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/billing', billingRouter);
  const started = await listen(app);
  try {
    const res = await fetch(`${started.url}/api/billing/refund-requests`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Payment never activated my plan.' }),
    });
    assert.equal(res.status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => {
      started.server.close((err) => (err ? reject(err) : resolve()));
    });
  }
});

test('requestRefund opens a support ticket for the signed-in user', { skip: !HAS_DB }, async () => {
  const user = await prisma.user.create({
    data: {
      piUserId: `refund-${crypto.randomUUID()}`,
      username: `refund-${crypto.randomUUID().slice(0, 8)}`,
      tier: 'PREMIUM',
    },
  });
  const now = new Date();
  await prisma.subscription.create({
    data: {
      userId: user.id,
      tier: 'PREMIUM',
      amount: '9.50000000',
      currency: 'PI',
      status: 'active',
      piTxId: `tx-${crypto.randomUUID()}`,
      periodStart: now,
      periodEnd: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    },
  });

  try {
    const result = await requestRefund(user.id, 'The paid plan never went live after checkout.');
    assert.equal(result.ticket.subject, REFUND_TICKET_SUBJECT);
    assert.equal(result.ticket.status, 'OPEN');
    assert.equal(result.subscription?.amount, '9.5');
    const stored = await prisma.supportTicket.findUnique({
      where: { id: result.ticket.id },
      include: { messages: true },
    });
    assert.ok(stored);
    assert.match(stored!.messages[0]?.body ?? '', /The paid plan never went live after checkout/);
  } finally {
    await prisma.supportTicketMessage.deleteMany({ where: { ticket: { userId: user.id } } });
    await prisma.supportTicket.deleteMany({ where: { userId: user.id } });
    await prisma.subscription.deleteMany({ where: { userId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
});
