import { apiClient } from './api';

/** Operator review queue — content-scanner holds. 403 for anyone who is not an operator. */
export type ReviewQueueStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface ReviewFinding {
  type: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  file?: string;
  detail?: string;
}

export interface ReviewEvent {
  id: string;
  action: 'FLAGGED' | 'APPROVED' | 'REJECTED' | 'PUBLISH_FAILED' | string;
  actorPiUserId: string | null;
  note: string | null;
  createdAt: string;
}

export interface ReviewQueueItem {
  deploymentId: string;
  projectId: string;
  projectName: string;
  owner: { id: string; username: string; piUserId: string };
  deploymentStatus: string;
  reviewStatus: ReviewQueueStatus | string;
  scanVerdict: string | null;
  findings: ReviewFinding[];
  rejectionReason: string | null;
  reviewedByPiUserId: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
  sizeBytes: string;
  holdAvailable: boolean;
  events: ReviewEvent[];
}

export interface ReviewQueuePage {
  status: ReviewQueueStatus;
  page: number;
  pageSize: number;
  total: number;
  items: ReviewQueueItem[];
}

export const operatorReviewApi = {
  list: (status: ReviewQueueStatus, page = 1, pageSize = 20) =>
    apiClient.get<ReviewQueuePage>('/operator/review', { params: { status, page, pageSize } }),
  get: (deploymentId: string) =>
    apiClient.get<{ item: ReviewQueueItem }>(`/operator/review/${deploymentId}`),
  approve: (deploymentId: string) =>
    apiClient.post<{ item: ReviewQueueItem }>(`/operator/review/${deploymentId}/approve`),
  reject: (deploymentId: string, reason: string) =>
    apiClient.post<{ item: ReviewQueueItem }>(`/operator/review/${deploymentId}/reject`, { reason }),
};
