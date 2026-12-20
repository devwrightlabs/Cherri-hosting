/**
 * T2.3 — Operator review queue.
 *
 * Unit tests cover the scan gate, owner copy, and hold rollback.
 * HTTP tests cover operator RBAC, listing/filtering/pagination, approve and
 * reject transitions, the audit trail, and invalid transitions.
 *
 * No database. The in-memory store is the persistence double; requireOperator
 * is the real allowlist gate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import express from 'express';
import type { AddressInfo } from 'net';
import type { RequestHandler } from 'express';

import { ScanVerdict } from '../services/safety/contentScanner';
import {
  actionForScanVerdict,
  ownerReviewMessage,
  presentOwnerDeployment,
  PENDING_REVIEW_MESSAGE,
} from '../services/safety/contentReviewPolicy';
import {
  approveFlaggedDeployment,
  flagSuspiciousDeployment,
  rejectFlaggedDeployment,
} from '../services/safety/contentReviewService';
import {
  InMemoryContentReviewStore,
  type ContentReviewStore,
  type ReviewFinding,
} from '../services/safety/contentReviewStore';
import { ReviewHoldStore } from '../services/safety/reviewHoldStore';
import {
  createOperatorReviewRouter,
  operatorReviewRouter,
} from '../routes/operatorReview';
import type { AuthenticatedRequest } from '../middleware/piAuth';

const OPERATOR = { id: 'op-1', piUserId: 'operator-pi', username: 'ops', tier: 'FREE' };
const OWNER = { id: 'user-1', piUserId: 'pi-owner', username: 'pioneer', tier: 'FREE' };

const FINDING: ReviewFinding = {
  type: 'eval-execution',
  description: 'Obfuscated JavaScript detected: eval execution',
  severity: 'warning',
  file: 'app.js',
};

function asUser(user: typeof OPERATOR): RequestHandler {
  return (req, _res, next) => {
    (req as AuthenticatedRequest).user = user;
    next();
  };
}

function listen(app: express.Express): Promise<{ port: number; close: () => Promise<void> }> {
  const server = http.createServer(app);
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      resolve({
        port: address.port,
        close: () =>
          new Promise((done, fail) => {
            server.close((err) => (err ? fail(err) : done()));
          }),
      });
    });
    server.on('error', reject);
  });
}

function call(
  port: number,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method,
        headers: payload
          ? {
              'content-type': 'application/json',
              'content-length': Buffer.byteLength(payload),
            }
          : undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk as Buffer));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: Record<string, unknown> = {};
          if (text) {
            try {
              json = JSON.parse(text) as Record<string, unknown>;
            } catch {
              json = { raw: text };
            }
          }
          resolve({ status: res.statusCode ?? 0, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function seed(
  store: InMemoryContentReviewStore,
  hold: ReviewHoldStore,
  id: string,
  withHold = true,
) {
  await store.flag({
    deploymentId: id,
    projectId: `proj-${id}`,
    projectName: 'Cafe',
    ownerUserId: OWNER.id,
    ownerUsername: OWNER.username,
    ownerPiUserId: OWNER.piUserId,
    verdict: 'SUSPICIOUS',
    findings: [FINDING],
    sizeBytes: '120',
  });
  if (withHold) {
    hold.put({
      deploymentId: id,
      projectId: `proj-${id}`,
      userId: OWNER.id,
      projectName: 'Cafe',
      pinFiles: [{ path: 'index.html', mimeType: 'text/html', buffer: Buffer.from('<html></html>') }],
      singleFile: null,
    });
  }
}

test('scan gate: CLEAN publishes, SUSPICIOUS holds, BLOCKED never publishes', () => {
  assert.equal(actionForScanVerdict(ScanVerdict.CLEAN), 'publish');
  assert.equal(actionForScanVerdict(ScanVerdict.SUSPICIOUS), 'hold');
  assert.equal(actionForScanVerdict(ScanVerdict.BLOCKED), 'block');
});

test('owner copy: pending and rejected are plain language and findings are stripped', () => {
  assert.equal(
    ownerReviewMessage({ status: 'PENDING_REVIEW', contentReviewStatus: 'PENDING' }),
    PENDING_REVIEW_MESSAGE,
  );
  assert.equal(
    ownerReviewMessage({
      status: 'REJECTED',
      contentReviewStatus: 'REJECTED',
      rejectionReason: 'Password form posts off-site.',
    }),
    'Your site was not published. Password form posts off-site.',
  );
  const presented = presentOwnerDeployment({
    id: 'd1',
    status: 'PENDING_REVIEW',
    contentReviewStatus: 'PENDING',
    contentScanFindings: '[{"type":"eval"}]',
    reviewEvents: [{ action: 'FLAGGED' }],
    cid: '',
  });
  assert.equal(presented.reviewMessage, PENDING_REVIEW_MESSAGE);
  assert.equal('contentScanFindings' in presented, false);
  assert.equal('reviewEvents' in presented, false);
});

test('flag keeps the scanned bytes, and drops them if the review row cannot be saved', async () => {
  const hold = new ReviewHoldStore();
  const store = {
    async flag() {
      throw new Error('database unavailable');
    },
  } as unknown as ContentReviewStore;
  await assert.rejects(() =>
    flagSuspiciousDeployment(
      {
        deploymentId: 'd-flag',
        projectId: 'p1',
        projectName: 'Cafe',
        ownerUserId: 'user-1',
        ownerUsername: 'pioneer',
        ownerPiUserId: 'pi-owner',
        verdict: 'SUSPICIOUS',
        findings: [FINDING],
        pinFiles: [{ path: 'a.js', mimeType: 'text/javascript', buffer: Buffer.from('eval(1)') }],
        singleFile: null,
      },
      { store, hold },
    ),
  );
  assert.equal(hold.has('d-flag'), false);
});

test('operator review HTTP: auth, queue, decisions, audit, invalid transitions', async () => {
  const prior = process.env.OPERATOR_PI_USER_IDS;
  process.env.OPERATOR_PI_USER_IDS = 'operator-pi';

  const store = new InMemoryContentReviewStore();
  const hold = new ReviewHoldStore();
  const published: string[] = [];
  let failPublish = false;
  const publish = async (bundle: { deploymentId: string }) => {
    published.push(bundle.deploymentId);
    if (failPublish) throw new Error('Pinata refused the pin.');
    return { cid: 'bafyapproved' };
  };

  const operatorApp = express();
  operatorApp.use(express.json());
  operatorApp.use(
    '/api/operator/review',
    createOperatorReviewRouter({
      store,
      hold,
      publish,
      authenticate: asUser(OPERATOR),
    }),
  );

  const ownerApp = express();
  ownerApp.use(express.json());
  ownerApp.use(
    '/api/operator/review',
    createOperatorReviewRouter({
      store,
      hold,
      publish,
      authenticate: asUser(OWNER),
    }),
  );

  const anonApp = express();
  anonApp.use(express.json());
  anonApp.use('/api/operator/review', operatorReviewRouter);

  const operator = await listen(operatorApp);
  const owner = await listen(ownerApp);
  const anon = await listen(anonApp);

  try {
    const unauth = await call(anon.port, 'GET', '/api/operator/review');
    assert.equal(unauth.status, 401);

    const denied = await call(owner.port, 'GET', '/api/operator/review');
    assert.equal(denied.status, 403);
    assert.match(String(denied.json.error), /Operator access required/);

    process.env.OPERATOR_PI_USER_IDS = '';
    const unconfigured = await call(operator.port, 'GET', '/api/operator/review');
    assert.equal(unconfigured.status, 503);
    process.env.OPERATOR_PI_USER_IDS = 'operator-pi';

    await seed(store, hold, 'd1');
    await seed(store, hold, 'd2');
    await seed(store, hold, 'd3', false);

    const badFilter = await call(operator.port, 'GET', '/api/operator/review?status=LIVE');
    assert.equal(badFilter.status, 400);
    const badPage = await call(operator.port, 'GET', '/api/operator/review?page=0');
    assert.equal(badPage.status, 400);
    const badSize = await call(operator.port, 'GET', '/api/operator/review?pageSize=51');
    assert.equal(badSize.status, 400);

    const page1 = await call(operator.port, 'GET', '/api/operator/review?status=PENDING&page=1&pageSize=2');
    assert.equal(page1.status, 200);
    assert.equal(page1.json.total, 3);
    assert.equal((page1.json.items as unknown[]).length, 2);

    const page2 = await call(operator.port, 'GET', '/api/operator/review?status=PENDING&page=2&pageSize=2');
    assert.equal((page2.json.items as unknown[]).length, 1);

    const detail = await call(operator.port, 'GET', '/api/operator/review/d1');
    assert.equal(detail.status, 200);
    const detailItem = detail.json.item as {
      findings: { type: string }[];
      holdAvailable: boolean;
      events: { action: string; actorPiUserId: string | null }[];
      owner: { username: string };
    };
    assert.equal(detailItem.findings[0].type, 'eval-execution');
    assert.equal(detailItem.holdAvailable, true);
    assert.equal(detailItem.owner.username, 'pioneer');
    assert.deepEqual(
      detailItem.events.map((event) => event.action),
      ['FLAGGED'],
    );
    assert.equal(detailItem.events[0].actorPiUserId, null);

    const ownerApprove = await call(owner.port, 'POST', '/api/operator/review/d1/approve', {
      reviewedByPiUserId: 'spoof',
    });
    assert.equal(ownerApprove.status, 403);
    assert.equal(published.length, 0);
    assert.equal((await store.get('d1'))?.reviewStatus, 'PENDING');

    const missingHold = await call(operator.port, 'POST', '/api/operator/review/d3/approve');
    assert.equal(missingHold.status, 409);
    assert.equal(missingHold.json.code, 'hold_missing');
    assert.equal(published.length, 0);
    assert.equal((await store.get('d3'))?.reviewStatus, 'PENDING');

    failPublish = true;
    const publishFailed = await call(operator.port, 'POST', '/api/operator/review/d2/approve');
    assert.equal(publishFailed.status, 502);
    failPublish = false;
    const afterFail = await store.get('d2');
    assert.equal(afterFail?.reviewStatus, 'PENDING');
    assert.equal(afterFail?.deploymentStatus, 'PENDING_REVIEW');
    assert.ok(afterFail?.events.some((event) => event.action === 'PUBLISH_FAILED'));
    assert.equal(hold.has('d2'), true);

    const approved = await call(operator.port, 'POST', '/api/operator/review/d1/approve', {
      reviewedByPiUserId: 'spoof',
    });
    assert.equal(approved.status, 200);
    const approvedItem = approved.json.item as {
      reviewStatus: string;
      deploymentStatus: string;
      reviewedByPiUserId: string;
      events: { action: string; actorPiUserId: string | null }[];
    };
    assert.equal(approvedItem.reviewStatus, 'APPROVED');
    assert.equal(approvedItem.deploymentStatus, 'ACTIVE');
    assert.equal(approvedItem.reviewedByPiUserId, 'operator-pi');
    assert.deepEqual(
      approvedItem.events.map((event) => event.action),
      ['FLAGGED', 'APPROVED'],
    );
    assert.equal(approvedItem.events[1].actorPiUserId, 'operator-pi');
    assert.equal(hold.has('d1'), false);
    assert.ok(
      store.notifications.some(
        (note) => note.type === 'SITE_REVIEW_APPROVED' && note.userId === OWNER.id,
      ),
    );

    const again = await call(operator.port, 'POST', '/api/operator/review/d1/approve');
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'invalid_transition');
    assert.equal(published.filter((id) => id === 'd1').length, 1);

    const rejectApproved = await call(operator.port, 'POST', '/api/operator/review/d1/reject', {
      reason: 'too late',
    });
    assert.equal(rejectApproved.status, 409);

    const blank = await call(operator.port, 'POST', '/api/operator/review/d2/reject', { reason: '   ' });
    assert.equal(blank.status, 400);
    assert.equal(blank.json.code, 'reason_required');
    assert.equal((await store.get('d2'))?.reviewStatus, 'PENDING');

    const huge = await call(operator.port, 'POST', '/api/operator/review/d2/reject', {
      reason: 'x'.repeat(1001),
    });
    assert.equal(huge.status, 400);

    const ownerReject = await call(owner.port, 'POST', '/api/operator/review/d2/reject', {
      reason: 'I am the owner',
    });
    assert.equal(ownerReject.status, 403);
    assert.equal((await store.get('d2'))?.reviewStatus, 'PENDING');

    const rejected = await call(operator.port, 'POST', '/api/operator/review/d2/reject', {
      reason: 'The password form posts credentials to another site.',
    });
    assert.equal(rejected.status, 200);
    const rejectedItem = rejected.json.item as {
      reviewStatus: string;
      deploymentStatus: string;
      rejectionReason: string;
      reviewedByPiUserId: string;
      events: { action: string; note: string | null }[];
    };
    assert.equal(rejectedItem.reviewStatus, 'REJECTED');
    assert.equal(rejectedItem.deploymentStatus, 'REJECTED');
    assert.equal(rejectedItem.rejectionReason, 'The password form posts credentials to another site.');
    assert.equal(rejectedItem.reviewedByPiUserId, 'operator-pi');
    assert.equal(rejectedItem.events.at(-1)?.action, 'REJECTED');
    assert.equal(rejectedItem.events.at(-1)?.note, rejectedItem.rejectionReason);
    assert.equal(hold.has('d2'), false);
    const ownerNote = store.notifications.find((note) => note.type === 'SITE_REVIEW_REJECTED');
    assert.ok(ownerNote);
    assert.match(ownerNote.message, /password form posts credentials/i);
    assert.equal(
      ownerReviewMessage({
        status: 'REJECTED',
        contentReviewStatus: 'REJECTED',
        rejectionReason: rejectedItem.rejectionReason,
      }),
      `Your site was not published. ${rejectedItem.rejectionReason}`,
    );

    const approveRejected = await call(operator.port, 'POST', '/api/operator/review/d2/approve');
    assert.equal(approveRejected.status, 409);
    assert.equal(published.includes('d2'), true);
    assert.equal(published.filter((id) => id === 'd2').length, 1);

    const pendingLeft = await call(operator.port, 'GET', '/api/operator/review?status=PENDING');
    assert.equal(pendingLeft.json.total, 1);
    const rejectedList = await call(operator.port, 'GET', '/api/operator/review?status=REJECTED');
    assert.equal(rejectedList.json.total, 1);
    const approvedList = await call(operator.port, 'GET', '/api/operator/review?status=APPROVED');
    assert.equal(approvedList.json.total, 1);

    const missing = await call(operator.port, 'GET', '/api/operator/review/does-not-exist');
    assert.equal(missing.status, 404);
  } finally {
    await operator.close();
    await owner.close();
    await anon.close();
    if (prior === undefined) delete process.env.OPERATOR_PI_USER_IDS;
    else process.env.OPERATOR_PI_USER_IDS = prior;
  }
});

test('approve of an already-live hold does not pin again, and reject refuses a live site', async () => {
  const store = new InMemoryContentReviewStore();
  const hold = new ReviewHoldStore();
  await seed(store, hold, 'live-1');
  store.setDeploymentStatus('live-1', 'ACTIVE');
  let pins = 0;
  const approved = await approveFlaggedDeployment(
    { deploymentId: 'live-1', actorPiUserId: 'operator-pi' },
    {
      store,
      hold,
      publish: async () => {
        pins += 1;
        return { cid: 'nope' };
      },
    },
  );
  assert.equal(pins, 0);
  assert.equal(approved.reviewStatus, 'APPROVED');

  await seed(store, hold, 'live-2');
  store.setDeploymentStatus('live-2', 'ACTIVE');
  await assert.rejects(
    () => rejectFlaggedDeployment({ deploymentId: 'live-2', actorPiUserId: 'operator-pi', reason: 'no' }, { store, hold }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'invalid_transition');
      return true;
    },
  );
  assert.equal((await store.get('live-2'))?.reviewStatus, 'PENDING');
  assert.equal(hold.has('live-2'), true);
});

test('a second decision waits out an in-flight approval instead of double-publishing', async () => {
  const store = new InMemoryContentReviewStore();
  const hold = new ReviewHoldStore();
  await seed(store, hold, 'race-1');
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let started!: () => void;
  const startedGate = new Promise<void>((resolve) => {
    started = resolve;
  });
  let pins = 0;
  const first = approveFlaggedDeployment(
    { deploymentId: 'race-1', actorPiUserId: 'operator-pi' },
    {
      store,
      hold,
      publish: async () => {
        pins += 1;
        started();
        await gate;
        return { cid: 'bafy' };
      },
    },
  );
  await startedGate;
  await assert.rejects(
    () =>
      approveFlaggedDeployment(
        { deploymentId: 'race-1', actorPiUserId: 'operator-pi' },
        {
          store,
          hold,
          publish: async () => {
            pins += 1;
            return { cid: 'bafy-2' };
          },
        },
      ),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'in_progress');
      return true;
    },
  );
  release();
  const approved = await first;
  assert.equal(approved.reviewStatus, 'APPROVED');
  assert.equal(pins, 1);
});
