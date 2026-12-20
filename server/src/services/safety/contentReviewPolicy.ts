/**
 * Pure review-queue rules. No database, no network.
 *
 * A flagged deploy is contentReviewStatus=PENDING and is not live.
 * Approve is only legal from PENDING, and only becomes APPROVED after the
 * scanned bytes are actually published. Reject is only legal from PENDING and
 * requires an operator-written reason. Regular users never reach these checks —
 * the route is behind requireOperator — but the transitions themselves also
 * refuse anything that is not an open review.
 */

import { ScanVerdict } from './contentScanner';

export type ContentReviewStatus = 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewQueueStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type ReviewAction = 'FLAGGED' | 'APPROVED' | 'REJECTED' | 'PUBLISH_FAILED';
export type ScanGate = 'publish' | 'hold' | 'block';

export const REJECTION_REASON_MAX = 1000;

export const PENDING_REVIEW_MESSAGE =
  'Your site is waiting for an operator review before it can go live. It has not been published. You will be notified here when the review is finished.';

export function rejectedOwnerMessage(reason: string): string {
  return `Your site was not published. ${reason}`;
}

export function approvedOwnerMessage(): string {
  return 'An operator approved your site. It is published and live.';
}

/** What the pre-publish scanner gate should do with a verdict. */
export function actionForScanVerdict(verdict: ScanVerdict): ScanGate {
  if (verdict === ScanVerdict.BLOCKED) return 'block';
  if (verdict === ScanVerdict.SUSPICIOUS) return 'hold';
  return 'publish';
}

export class ContentReviewError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code:
      | 'invalid_transition'
      | 'reason_required'
      | 'hold_missing'
      | 'not_found'
      | 'in_progress'
      | 'publish_failed',
  ) {
    super(message);
    this.name = 'ContentReviewError';
  }
}

export function assertRejectionReason(reason: unknown): string {
  if (typeof reason !== 'string') {
    throw new ContentReviewError(
      'A rejection reason is required so the site owner knows why it was not published.',
      400,
      'reason_required',
    );
  }
  const trimmed = reason.trim();
  if (!trimmed) {
    throw new ContentReviewError(
      'A rejection reason is required so the site owner knows why it was not published.',
      400,
      'reason_required',
    );
  }
  if (trimmed.length > REJECTION_REASON_MAX) {
    throw new ContentReviewError(
      `Rejection reason must be ${REJECTION_REASON_MAX} characters or fewer.`,
      400,
      'reason_required',
    );
  }
  return trimmed;
}

/**
 * Approve/reject are legal only while the review is still open.
 * Already-approved, already-rejected, and never-flagged deploys are refused.
 */
export function assertReviewOpen(reviewStatus: ContentReviewStatus, action: 'approve' | 'reject'): void {
  if (reviewStatus === 'PENDING') return;
  const verb = action === 'approve' ? 'approved' : 'rejected';
  if (reviewStatus === 'APPROVED') {
    throw new ContentReviewError(
      `This site was already approved. It cannot be ${verb} again.`,
      409,
      'invalid_transition',
    );
  }
  if (reviewStatus === 'REJECTED') {
    throw new ContentReviewError(
      `This site was already rejected and cannot be published. It cannot be ${verb} again.`,
      409,
      'invalid_transition',
    );
  }
  throw new ContentReviewError(
    'This deployment is not in the review queue.',
    409,
    'invalid_transition',
  );
}

export function ownerReviewMessage(deployment: {
  status?: string | null;
  contentReviewStatus?: string | null;
  rejectionReason?: string | null;
}): string | null {
  const review = deployment.contentReviewStatus;
  const status = deployment.status;
  if (review === 'REJECTED' || status === 'REJECTED') {
    const reason = deployment.rejectionReason?.trim();
    return reason ? rejectedOwnerMessage(reason) : 'Your site was not published after operator review.';
  }
  if (review === 'PENDING' || status === 'PENDING_REVIEW') {
    return PENDING_REVIEW_MESSAGE;
  }
  if (review === 'APPROVED' && status === 'ACTIVE') {
    return approvedOwnerMessage();
  }
  return null;
}

/** Drop operator-only scanner internals and attach the plain owner message. */
export function presentOwnerDeployment<T extends {
  status?: string | null;
  contentReviewStatus?: string | null;
  rejectionReason?: string | null;
  contentScanFindings?: unknown;
  reviewEvents?: unknown;
}>(deployment: T): Omit<T, 'contentScanFindings' | 'reviewEvents'> & { reviewMessage: string | null } {
  const copy = { ...deployment };
  delete copy.contentScanFindings;
  delete copy.reviewEvents;
  return {
    ...copy,
    reviewMessage: ownerReviewMessage(deployment),
  };
}

export function summarizeFindings(findings: { description: string }[]): string {
  const text = findings
    .map((f) => f.description.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ');
  if (!text) return 'The content scanner flagged this site for operator review.';
  return text.length > 500 ? `${text.slice(0, 497)}...` : text;
}

export function pendingNotification(projectName: string): string {
  return `"${projectName}" is waiting for an operator review before it can go live. It has not been published.`;
}

export function approvedNotification(projectName: string): string {
  return `"${projectName}" was approved and is now live.`;
}

export function rejectedNotification(projectName: string, reason: string): string {
  return `"${projectName}" was not published. ${reason}`;
}
