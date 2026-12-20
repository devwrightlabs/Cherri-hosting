/**
 * Shared plain-language status labels — never show raw enum values to users.
 */

const DEPLOYMENT_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Published',
  SUPERSEDED: 'Previous',
  PENDING: 'Queued',
  UPLOADING: 'Uploading',
  PINNING: 'Publishing',
  FAILED: 'Failed',
  PENDING_REVIEW: 'Pending review',
  REJECTED: 'Not published',
};

const DEPLOYMENT_BADGE: Record<string, 'success' | 'warning' | 'error' | 'info' | 'default'> = {
  ACTIVE: 'success',
  SUPERSEDED: 'default',
  PENDING: 'warning',
  PENDING_REVIEW: 'warning',
  UPLOADING: 'info',
  PINNING: 'info',
  FAILED: 'error',
  REJECTED: 'error',
};

const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  PAST_DUE: 'Past due',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

const INVOICE_STATUS_LABEL: Record<string, string> = {
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  PENDING: 'Awaiting payment',
  OPEN: 'Awaiting payment',
};

/** Fallback: turn an unknown enum like SOME_STATE into "Some state". */
function humanize(status: string): string {
  const lower = status.toLowerCase().replace(/_/g, ' ');
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function deploymentStatusLabel(status: string): string {
  return DEPLOYMENT_STATUS_LABEL[status] ?? humanize(status);
}

export function deploymentStatusBadge(
  status: string,
): 'success' | 'warning' | 'error' | 'info' | 'default' {
  return DEPLOYMENT_BADGE[status] ?? 'default';
}

export function deploymentStatusDot(status?: string): string {
  if (status === 'ACTIVE') return 'bg-live';
  if (status === 'FAILED' || status === 'REJECTED') return 'bg-red-400';
  if (!status) return 'bg-surface-600';
  return 'bg-amber-400';
}

/** Owner-facing sentence for a held or rejected deploy. Prefers the server copy. */
export function ownerFacingReview(deployment: {
  status?: string;
  rejectionReason?: string | null;
  reviewMessage?: string | null;
}): string | null {
  if (deployment.reviewMessage) return deployment.reviewMessage;
  if (deployment.status === 'PENDING_REVIEW') {
    return 'Your site is waiting for an operator review before it can go live. It has not been published. You will be notified here when the review is finished.';
  }
  if (deployment.status === 'REJECTED') {
    const reason = deployment.rejectionReason?.trim();
    return reason
      ? `Your site was not published. ${reason}`
      : 'Your site was not published after operator review.';
  }
  return null;
}

export function subscriptionStatusLabel(status: string): string {
  return SUBSCRIPTION_STATUS_LABEL[status] ?? humanize(status);
}

export function invoiceStatusLabel(status: string): string {
  return INVOICE_STATUS_LABEL[status] ?? humanize(status);
}
