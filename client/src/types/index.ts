export type Tier = 'FREE' | 'PREMIUM' | 'TIER1' | 'TIER2' | 'TIER3' | 'TIER4';

export type DeploymentStatus =
  | 'PENDING'
  | 'UPLOADING'
  | 'PINNING'
  | 'ACTIVE'
  | 'SUPERSEDED'
  | 'FAILED'
  | 'PENDING_REVIEW'
  | 'REJECTED';

export interface User {
  id: string;
  piUserId: string;
  username: string;
  tier: Tier;
  storageUsed: number;
  storageLimit: number;
  createdAt: string;
  /** True when this Pi user is on the operator allowlist. */
  isOperator?: boolean;
}

/** Operator-safe backend backup status. NEVER carries Railway ids/domains. */
export interface BackendBackupStatus {
  status: string;
  lastBackupAt?: string | null;
  lastBackupStatus?: string | null;
  lastBackupFailureReason?: string | null;
}

export interface Project {
  id: string;
  name: string;
  description?: string;
  userId: string;
  customDomain?: string;
  piValidationKey?: string | null;
  piPrivacyUrl?: string | null;
  piTermsUrl?: string | null;
  piDomainVerified?: boolean;
  piSmokeTestPassed?: boolean;
  piProxyEnabled?: boolean;
  piApiKeyConfigured?: boolean;
  ipfsAddonEnabled?: boolean;
  lifecycleStatus?: string;
  deletionFailureReason?: string | null;
  createdAt: string;
  updatedAt: string;
  deployments: Deployment[];
  activeDeploymentId?: string | null;
  /** Present only when the project has a provisioned backend. */
  backendService?: BackendBackupStatus | null;
  _count?: { deployments: number };
  /** Caller's role on this project: VIEWER | DEPLOYER | ADMIN. Owner is ADMIN. */
  role?: 'VIEWER' | 'DEPLOYER' | 'ADMIN';
  isOwner?: boolean;
}

export type ProjectRole = 'VIEWER' | 'DEPLOYER' | 'ADMIN';
export type AnalyticsRange = '24h' | '7d' | '30d';

export interface AnalyticsBucket {
  t: string;
  requests: number;
  bandwidthBytes: number;
  errors: number;
  p95LatencyMs: number | null;
  uptimePercent: number | null;
}

export interface AnalyticsSnapshot {
  range: AnalyticsRange;
  empty: boolean;
  hasTraffic: boolean;
  hasUptime: boolean;
  totalRequests: number;
  bandwidthBytes: number;
  bandwidthQuotaBytes: number;
  bandwidthUsedPercent: number;
  uptimePercent: number | null;
  p95LatencyMs: number | null;
  statusBreakdown: { '2xx': number; '4xx': number; '5xx': number; other: number };
  series: AnalyticsBucket[];
  uptimeStrip: Array<{
    t: string;
    status: 'up' | 'down' | 'degraded' | 'unknown';
    uptimePercent: number | null;
  }>;
  projectCount?: number;
}

export interface ProjectMemberRow {
  id: string;
  userId: string | null;
  piUsername: string;
  role: ProjectRole;
  status: 'PENDING' | 'ACTIVE' | 'REVOKED';
  invitedBy?: string;
  createdAt?: string;
  isOwner?: boolean;
}

export interface ProjectInviteRow {
  id: string;
  token?: string;
  piUsername: string;
  role: ProjectRole;
  status: string;
  expiresAt: string;
  createdAt: string;
  memberId?: string | null;
}

export interface ProjectBackupRow {
  id: string;
  projectId: string;
  deploymentId: string | null;
  label: string;
  trigger: 'AUTO' | 'MANUAL' | string;
  sizeBytes: string;
  checksum: string | null;
  status: string;
  failureReason: string | null;
  createdAt: string;
}

/** Post-pin live-link verification result. VERIFIED = the gateway actually
 *  returned the site's HTML; anything less is shown honestly, never as "live". */
export type LiveCheckStatus = 'UNCHECKED' | 'VERIFIED' | 'INDETERMINATE' | 'FAILED';

export interface Deployment {
  id: string;
  projectId: string;
  cid: string;
  gateway: string;
  size: number;
  status: DeploymentStatus;
  /** Human-readable failure detail (real Pinata error) when status === 'FAILED'. */
  failureReason?: string | null;
  /** NONE | PENDING | APPROVED | REJECTED */
  contentReviewStatus?: 'NONE' | 'PENDING' | 'APPROVED' | 'REJECTED' | string;
  /** Operator reason shown when the site was not published. */
  rejectionReason?: string | null;
  /** Plain-language review status for the site owner. Null when there is nothing to say. */
  reviewMessage?: string | null;
  /** Entry file within the pinned directory (e.g. "index.html"). */
  entryPath?: string | null;
  liveCheckStatus?: LiveCheckStatus;
  /** Honest detail for INDETERMINATE / FAILED live checks. */
  liveCheckDetail?: string | null;
  liveCheckAt?: string | null;
  version?: number;
  versionNumber?: number;
  sourceNote?: string | null;
  hostingTarget?: 'CLOUDFLARE' | 'CLOUDFLARE_IPFS' | string;
  previewUrl?: string | null;
  cloudflareDeploymentId?: string | null;
  isCurrent?: boolean;
  ipfsPinned?: boolean;
  ipfsAddonMessage?: string | null;
  durationMs?: number | null;
  rolledBackFromId?: string | null;
  rolledBackAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TimelineStepName =
  | 'queued'
  | 'validating'
  | 'building'
  | 'uploading'
  | 'publishing'
  | 'live'
  | 'failed';

export type TimelineStepStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type LogLevel = 'info' | 'warn' | 'error';

export interface TimelineStep {
  step: TimelineStepName;
  status: TimelineStepStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  detail: string | null;
}

export interface DeploymentLogLine {
  id: string;
  seq: number;
  level: LogLevel;
  message: string;
  step: string | null;
  createdAt: string;
}

export interface DeploymentLogsPayload {
  deploymentId: string;
  version: number;
  status: string;
  timeline: TimelineStep[];
  lines: DeploymentLogLine[];
  nextCursor: number | null;
  totalLines: number;
}

export interface DeploymentHistoryItem {
  id: string;
  version: number;
  versionLabel: string;
  status: string;
  isActive: boolean;
  cid: string;
  gateway: string;
  size: string;
  durationMs: number | null;
  hostingTarget: string;
  sourceNote: string | null;
  createdAt: string;
  finishedAt: string | null;
  rolledBackFromId: string | null;
  rolledBackBy: string | null;
  rolledBackAt: string | null;
  failureReason: string | null;
}

export interface DeploymentHistoryPayload {
  projectId: string;
  activeDeploymentId: string | null;
  deployments: DeploymentHistoryItem[];
}

export interface Subscription {
  id: string;
  userId: string;
  tier: Tier;
  piTxId?: string;
  amount: number;
  currency: string;
  status: string;
  periodStart: string;
  periodEnd: string;
  createdAt: string;
}

// Pi Network SDK types
export interface PiUser {
  uid: string;
  username: string;
  /** Wallet address, present when 'wallet_address' scope is granted. */
  walletAddress?: string;
}

export interface PiAuthResult {
  accessToken: string;
  user: PiUser;
}

export interface PiPaymentCallbacks {
  onReadyForServerApproval: (paymentId: string) => void;
  onReadyForServerCompletion: (paymentId: string, txid: string) => void;
  onCancel: (paymentId: string) => void;
  onError: (error: Error, payment?: PiPaymentDTO) => void;
}

export interface PiPaymentDTO {
  identifier: string;
  user_uid: string;
  amount: number;
  memo: string;
  metadata: Record<string, unknown>;
  status: {
    developer_approved: boolean;
    transaction_verified: boolean;
    developer_completed: boolean;
    cancelled: boolean;
    user_cancelled: boolean;
  };
}

declare global {
  interface Window {
    Pi?: {
      init: (config: { version: string }) => Promise<void> | void;
      authenticate: (
        scopes: string[],
        onIncompletePaymentFound?: (payment: PiPaymentDTO) => void,
      ) => Promise<PiAuthResult>;
      createPayment: (
        paymentData: { amount: number; memo: string; metadata: Record<string, unknown> },
        callbacks: PiPaymentCallbacks,
      ) => void;
      /**
       * PiRC2 recurring-subscription allowance approval. This is part of Pi's
       * on-chain subscription standard and is only present in Pi Browser builds
       * that support PiRC2. Optional so the app degrades honestly where absent.
       */
      createSubscription?: (
        subscriptionData: {
          amount: number;
          interval: { days: number };
          cycles: number;
          memo: string;
          metadata: Record<string, unknown>;
        },
      ) => Promise<PiAllowanceApproval>;
    };
  }
}

export interface PiAllowanceApproval {
  /** Hash of the on-chain allowance approval transaction. */
  txid: string;
  /** Subscriber's on-chain account address that granted the allowance. */
  address: string;
}
