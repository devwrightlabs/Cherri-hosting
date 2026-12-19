/**
 * Operator review workflow.
 *
 * Flag stores the scanner verdict and holds the exact bytes that were scanned.
 * Approve publishes those bytes, then records APPROVED only if the publish
 * actually went live. Reject discards the bytes, blocks publication, and
 * stores the operator's reason for the owner. Reviewer identity always comes
 * from the authenticated operator, never from the request body.
 */

import { describePinError } from '../ipfs';
import {
  ContentReviewError,
  assertRejectionReason,
  assertReviewOpen,
  type ReviewQueueStatus,
} from './contentReviewPolicy';
import {
  prismaContentReviewStore,
  type ContentReviewStore,
  type FlagDeploymentInput,
  type ReviewRecord,
} from './contentReviewStore';
import { reviewHoldStore, type HeldPublish, type ReviewHoldStore } from './reviewHoldStore';

export type ClearedPublisher = (bundle: HeldPublish) => Promise<{ cid: string }>;

export interface ReviewDeps {
  store: ContentReviewStore;
  hold: ReviewHoldStore;
  publish?: ClearedPublisher;
}

const defaultDeps: ReviewDeps = {
  store: prismaContentReviewStore,
  hold: reviewHoldStore,
};

const decisionLocks = new Set<string>();

async function withDecisionLock<T>(deploymentId: string, fn: () => Promise<T>): Promise<T> {
  if (decisionLocks.has(deploymentId)) {
    throw new ContentReviewError(
      'A review decision is already in progress for this site.',
      409,
      'in_progress',
    );
  }
  decisionLocks.add(deploymentId);
  try {
    return await fn();
  } finally {
    decisionLocks.delete(deploymentId);
  }
}

export async function flagSuspiciousDeployment(
  input: FlagDeploymentInput & {
    pinFiles: HeldPublish['pinFiles'];
    singleFile: HeldPublish['singleFile'];
    ipfsAddon?: boolean;
  },
  deps: ReviewDeps = defaultDeps,
): Promise<ReviewRecord> {
  deps.hold.put({
    deploymentId: input.deploymentId,
    projectId: input.projectId,
    userId: input.ownerUserId,
    projectName: input.projectName,
    pinFiles: input.pinFiles,
    singleFile: input.singleFile,
    ipfsAddon: input.ipfsAddon,
  });
  try {
    return await deps.store.flag(input);
  } catch (err) {
    deps.hold.discard(input.deploymentId);
    throw err;
  }
}

export async function listReviewQueue(
  query: { status: ReviewQueueStatus; page: number; pageSize: number },
  deps: ReviewDeps = defaultDeps,
): Promise<{ items: ReviewRecord[]; total: number; page: number; pageSize: number }> {
  const result = await deps.store.list(query);
  return { ...result, page: query.page, pageSize: query.pageSize };
}

export async function getReviewDetail(
  deploymentId: string,
  deps: ReviewDeps = defaultDeps,
): Promise<ReviewRecord> {
  const record = await deps.store.get(deploymentId);
  if (!record) {
    throw new ContentReviewError('Flagged site not found.', 404, 'not_found');
  }
  return record;
}

export function holdAvailable(deploymentId: string, deps: ReviewDeps = defaultDeps): boolean {
  return deps.hold.has(deploymentId);
}

export async function approveFlaggedDeployment(
  input: { deploymentId: string; actorPiUserId: string },
  deps: ReviewDeps & { publish: ClearedPublisher },
): Promise<ReviewRecord> {
  return withDecisionLock(input.deploymentId, async () => {
    const current = await deps.store.get(input.deploymentId);
    if (!current) {
      throw new ContentReviewError('Flagged site not found.', 404, 'not_found');
    }
    assertReviewOpen(current.reviewStatus, 'approve');

    // A previous publish reached ACTIVE but the approval row did not commit.
    // Do not pin a second time.
    if (current.deploymentStatus !== 'ACTIVE') {
      const bundle = deps.hold.get(input.deploymentId);
      if (!bundle) {
        throw new ContentReviewError(
          'The scanned upload is no longer available, so this site cannot be published from the review queue. Ask the owner to submit it again, or reject it.',
          409,
          'hold_missing',
        );
      }
      try {
        await deps.publish(bundle);
      } catch (err) {
        const reason = describePinError(err);
        const after = await deps.store.get(input.deploymentId);
        if (after?.deploymentStatus === 'ACTIVE') {
          const approved = await deps.store.markApproved(input);
          if (approved) {
            deps.hold.discard(input.deploymentId);
            return approved;
          }
        }
        await deps.store.recordPublishFailure({
          deploymentId: input.deploymentId,
          actorPiUserId: input.actorPiUserId,
          note: reason,
        });
        throw new ContentReviewError(reason, 502, 'publish_failed');
      }
    }

    const approved = await deps.store.markApproved(input);
    if (!approved) {
      throw new ContentReviewError(
        'This site was already approved or rejected. It cannot be approved again.',
        409,
        'invalid_transition',
      );
    }
    deps.hold.discard(input.deploymentId);
    return approved;
  });
}

export async function rejectFlaggedDeployment(
  input: { deploymentId: string; actorPiUserId: string; reason: unknown },
  deps: ReviewDeps = defaultDeps,
): Promise<ReviewRecord> {
  const reason = assertRejectionReason(input.reason);
  return withDecisionLock(input.deploymentId, async () => {
    const current = await deps.store.get(input.deploymentId);
    if (!current) {
      throw new ContentReviewError('Flagged site not found.', 404, 'not_found');
    }
    assertReviewOpen(current.reviewStatus, 'reject');
    if (current.deploymentStatus === 'ACTIVE') {
      throw new ContentReviewError(
        'This site is already live. Reject it only before it is published.',
        409,
        'invalid_transition',
      );
    }
    const rejected = await deps.store.markRejected({
      deploymentId: input.deploymentId,
      actorPiUserId: input.actorPiUserId,
      reason,
    });
    if (!rejected) {
      throw new ContentReviewError(
        'This site was already approved or rejected. It cannot be rejected again.',
        409,
        'invalid_transition',
      );
    }
    deps.hold.discard(input.deploymentId);
    return rejected;
  });
}
