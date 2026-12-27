import axios from 'axios';
import type { PiEnv } from './piEnv';
import type {
  Deployment,
  DeploymentHistoryPayload,
  DeploymentLogsPayload,
  LogLevel,
} from '../types';

const BASE_URL = import.meta.env.VITE_API_URL ?? '';

/**
 * Origin the API/server is served from (no `/api` suffix). Used for resources
 * the server exposes outside `/api`, such as the sandboxed staging preview.
 * Empty string in production where client and server share an origin.
 */
export const API_BASE = BASE_URL;

export const apiClient = axios.create({
  baseURL: `${BASE_URL}/api`,
  headers: { 'Content-Type': 'application/json' },
  timeout: 30000,
  withCredentials: true,
});

// Inject auth token from localStorage on every request
apiClient.interceptors.request.use((config) => {
  const token = localStorage.getItem('pi_access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Auth
export const authApi = {
  signIn: (accessToken: string) =>
    apiClient.post('/auth/signin', { accessToken }),
  me: () => apiClient.get('/auth/me'),
  /** Clears the HttpOnly cherri_session cookie on the server. */
  signOut: () => apiClient.post('/auth/signout'),
};

// Support tickets — the only way to reach the operator (Pi-only app: no email).
export interface SupportTicketMessage {
  id: string;
  fromOperator: boolean;
  body: string;
  createdAt: string;
}

export interface SupportTicket {
  id: string;
  subject: string;
  status: 'OPEN' | 'AWAITING_OPERATOR' | 'AWAITING_USER' | 'CLOSED';
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  messages: SupportTicketMessage[];
}

export const supportApi = {
  list: () => apiClient.get<{ tickets: SupportTicket[] }>('/support/tickets'),
  create: (subject: string, body: string) =>
    apiClient.post<{ ticket: SupportTicket }>('/support/tickets', { subject, body }),
  get: (id: string) => apiClient.get<{ ticket: SupportTicket }>(`/support/tickets/${id}`),
  reply: (id: string, body: string) =>
    apiClient.post<{ ticket: SupportTicket }>(`/support/tickets/${id}/reply`, { body }),
  close: (id: string) => apiClient.post<{ ticket: SupportTicket }>(`/support/tickets/${id}/close`),
};

// Projects
export interface SiteExportInfo {
  cid: string;
  gatewayUrls: string[];
}

export interface ProjectUsage {
  projectId: string;
  periodStart: string;
  periodEnd: string;
  bandwidthBytes: string;
  computeRequests: string;
  storageBytes: string;
  estimatedCostMicroUsd: string;
  included: {
    bandwidthBytes: string;
    computeRequests: string;
    storageBytes: string;
  };
  percentOfIncluded: { bandwidth: number; compute: number; storage: number };
  creditBalanceMicroPi: string;
  creditBalancePi: string;
  hardCap: {
    enabled: boolean;
    maxBandwidthBytes: string;
    maxComputeRequests: string;
    maxStorageBytes: string;
    capReachedAction: string;
    capReachedAt: string | null;
    warning80: boolean;
    reached100: boolean;
    allowed: boolean;
    action: string | null;
    reason: string | null;
  };
}

export interface CreditPack {
  key: string;
  label: string;
  featured: boolean;
  pricePi: number;
  priceMicroPi: string;
  creditsMicroPi: string;
  creditsPi: number;
  grants: {
    bandwidthBytes: string;
    computeRequests: string;
    storageBytes: string;
  };
  summary: string;
}

export interface CreditTopUpIntent {
  id: string;
  projectId: string;
  packKey: string;
  pricePi: number;
  priceMicroPi: string;
  creditsMicroPi: string;
  status: string;
  paymentId: string | null;
  env: string;
  expiresAt: string;
  pack: CreditPack | null;
}

export const projectsApi = {
  list: () => apiClient.get('/projects'),
  get: (id: string) => apiClient.get(`/projects/${id}`),
  create: (data: { name: string; description?: string }) =>
    apiClient.post('/projects', data),
  update: (id: string, data: { name?: string; description?: string; customDomain?: string; ipfsAddonEnabled?: boolean }) =>
    apiClient.patch(`/projects/${id}`, data),
  delete: (id: string) => apiClient.delete(`/projects/${id}`),
  usage: (id: string) => apiClient.get<{ usage: ProjectUsage }>(`/projects/${id}/usage`),
  updateSpendCap: (
    id: string,
    data: {
      hardCapEnabled?: boolean;
      maxBandwidthBytes?: string;
      maxComputeRequests?: string;
      maxStorageBytes?: string;
      capReachedAction?: 'THROTTLE' | 'PAUSE';
    },
  ) => apiClient.put<{ usage: ProjectUsage }>(`/projects/${id}/spend-cap`, data),
  createCreditTopUp: (
    id: string,
    data: { packKey: string; idempotencyKey?: string; env?: PiEnv },
  ) => apiClient.post<{ intent: CreditTopUpIntent }>(`/projects/${id}/credits/top-up`, data),
  // The CID + public gateway links — the inherent no-lock-in guarantee.
  exportSiteInfo: (id: string) =>
    apiClient.get<SiteExportInfo>(`/projects/${id}/export/site`),
  // Best-effort CAR archive. Returns a Blob (CAR) OR a JSON fallback payload;
  // inspect the response content-type to tell them apart.
  exportSiteArchive: (id: string) =>
    apiClient.get(`/projects/${id}/export/site`, {
      params: { archive: 1 },
      responseType: 'blob',
      timeout: 60000,
    }),
  // Direct pg_dump stream of the owner's database. Blob download; honest 503 when
  // there is no live database to export.
  exportDatabase: (id: string) =>
    apiClient.get(`/projects/${id}/export/database`, {
      responseType: 'blob',
      timeout: 60000,
    }),
  isolation: (id: string) => apiClient.get<ProjectIsolationResponse>(`/projects/${id}/isolation`),
  scans: (id: string) => apiClient.get<{ scans: PreDeployScanReport[] }>(`/projects/${id}/security/scans`),
  runScan: (id: string, stageId?: string) =>
    apiClient.post<{ scan: PreDeployScanReport }>(`/projects/${id}/security/scan`, stageId ? { stageId } : {}),
  analytics: (id: string, range: '24h' | '7d' | '30d') =>
    apiClient.get(`/projects/${id}/analytics`, { params: { range } }),
  members: (id: string) => apiClient.get(`/projects/${id}/members`),
  inviteMember: (id: string, piUsername: string, role: string) =>
    apiClient.post(`/projects/${id}/members/invite`, { piUsername, role }),
  changeMemberRole: (id: string, memberId: string, role: string) =>
    apiClient.patch(`/projects/${id}/members/${memberId}`, { role }),
  revokeMember: (id: string, memberId: string) =>
    apiClient.delete(`/projects/${id}/members/${memberId}`),
  backups: (id: string) => apiClient.get(`/projects/${id}/backups`),
  createBackup: (id: string, label?: string) =>
    apiClient.post(`/projects/${id}/backups`, label ? { label } : {}),
  downloadBackup: (id: string, backupId: string) =>
    apiClient.get(`/projects/${id}/backups/${backupId}/download`, {
      responseType: 'blob',
      timeout: 60000,
    }),
  restoreBackup: (id: string, backupId: string) =>
    apiClient.post(`/projects/${id}/backups/${backupId}/restore`),
  listCustomHostnames: (id: string) =>
    apiClient.get<CustomHostnameListResponse>(`/projects/${id}/custom-hostnames`),
  addCustomHostname: (id: string, hostname: string) =>
    apiClient.post<{ hostname: CustomHostname }>(`/projects/${id}/custom-hostnames`, { hostname }),
  refreshCustomHostname: (id: string, hostnameId: string) =>
    apiClient.post<{ hostname: CustomHostname }>(
      `/projects/${id}/custom-hostnames/${hostnameId}/refresh`,
    ),
  removeCustomHostname: (id: string, hostnameId: string) =>
    apiClient.delete(`/projects/${id}/custom-hostnames/${hostnameId}`),
  importPiStudio: (id: string, file: File, onUploadProgress?: (percent: number) => void) => {
    const formData = new FormData();
    formData.append('file', file, file.name);
    return apiClient.post<PiStudioImportResult>(`/projects/${id}/import/pi-studio`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 180000,
      onUploadProgress: onUploadProgress
        ? (event) => {
            if (event.total) onUploadProgress(Math.round((event.loaded / event.total) * 100));
          }
        : undefined,
    });
  },
  piReadiness: (id: string) => apiClient.get<PiReadinessResponse>(`/projects/${id}/pi-readiness`),
  updatePiConfig: (id: string, data: PiConfigUpdate) =>
    apiClient.patch(`/projects/${id}/pi-config`, data),
  enablePiProxy: (
    id: string,
    data: { piApiKey: string; paymentPolicy: PiPaymentPolicy },
  ) => apiClient.post<PiProxyEnableResult>(`/projects/${id}/pi-proxy/enable`, data),
  deploymentHistory: (id: string) =>
    apiClient.get<DeploymentHistoryPayload>(`/projects/${id}/deployments/history`),
  rollbackDeployment: (projectId: string, deploymentId: string) =>
    apiClient.post<{ activeDeployment: Deployment; rolledBackFromId: string | null }>(
      `/projects/${projectId}/deployments/${deploymentId}/rollback`,
    ),
};

export const analyticsApi = {
  overview: (range: '24h' | '7d' | '30d') =>
    apiClient.get('/analytics/overview', { params: { range } }),
};

export const invitesApi = {
  pending: () => apiClient.get('/invites/pending'),
  accept: (token: string) => apiClient.post(`/invites/${token}/accept`),
};

export interface DnsRecordInstruction {
  type: 'CNAME' | 'TXT';
  name: string;
  value: string;
  purpose: string;
}

export interface AutoFixCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export interface AutoFixPatch {
  id: string;
  applied: boolean;
  detail: string;
}

export interface PiStudioImportResult {
  stageId: string;
  previewPath: string;
  entryPoint: string;
  fileCount: number;
  totalBytes: number;
  summary: { checks: AutoFixCheck[]; fixes: AutoFixPatch[] };
}

export interface ScoreItem {
  id: string;
  passed: boolean;
  label: string;
  detail: string;
}

export interface OrganicUsage {
  visits30d: number;
  visits365d: number;
  authSignIns30d: number;
  authSignIns365d: number;
  completedTransactions30d: number;
  completedTransactions365d: number;
  activeDays30d: number;
  activeDays365d: number;
  empty: boolean;
  emptyState: string;
}

export interface PiReadinessScorecard {
  score: number;
  technical: ScoreItem[];
  organic: OrganicUsage;
  checklist: ScoreItem[];
}

export interface PiReadinessResponse {
  projectId: string;
  customDomain: string | null;
  liveUrl: string | null;
  scorecard: PiReadinessScorecard;
}

export interface PiPaymentPolicy {
  allowedAmounts?: number[];
  maxAmount?: number;
  requiredMemoPrefix?: string;
}

export interface PiConfigUpdate {
  piValidationKey?: string | null;
  piPrivacyUrl?: string | null;
  piTermsUrl?: string | null;
  piDomainVerified?: boolean;
  piSmokeTestPassed?: boolean;
  paymentPolicy?: PiPaymentPolicy | null;
}

export interface PiProxyEnableResult {
  enabled: boolean;
  proxyKey: string;
  approveUrl: string;
  completeUrl: string;
  note: string;
}

export type ScanStatus = 'PASS' | 'WARN' | 'BLOCKED';
export type FindingSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface PreDeployFinding {
  ruleId: string;
  severity: FindingSeverity;
  file: string;
  snippet: string;
  message: string;
  remediation: string;
}

export interface PreDeployScanReport {
  id: string;
  projectId: string;
  deploymentId: string | null;
  status: ScanStatus;
  findings: PreDeployFinding[];
  filesScanned: number;
  trigger: string;
  createdAt: string;
}

export interface ProjectIsolationResponse {
  isolation: {
    isolated: boolean;
    d1Namespace: string;
    r2Prefix: string;
    workerIsolationKey: string;
  };
  quota: {
    tier: string;
    limits: {
      requestsPerMinute: number;
      dailyRequestCap: number;
      burstLimit: number;
      burstWindowMs: number;
      payloadSizeCap: number;
    };
    usedThisMinute: number;
    usedToday: number;
    usedBurst: number;
    remainingMinute: number;
    remainingDay: number;
    remainingBurst: number;
  };
}

export type EnvScope = 'production' | 'preview' | 'all';

export interface ProjectEnvVar {
  id: string;
  key: string;
  value: string;
  isSecret: boolean;
  scope: EnvScope;
  createdAt: string;
  updatedAt: string;
}

export const projectEnvApi = {
  list: (projectId: string) =>
    apiClient.get<{ vars: ProjectEnvVar[] }>(`/projects/${projectId}/env`),
  save: (
    projectId: string,
    data: { key: string; value: string; isSecret: boolean; scope: EnvScope },
  ) => apiClient.post<{ variable: ProjectEnvVar }>(`/projects/${projectId}/env`, data),
  reveal: (projectId: string, varId: string) =>
    apiClient.post<{ variable: ProjectEnvVar }>(`/projects/${projectId}/env/${varId}/reveal`),
  remove: (projectId: string, varId: string) =>
    apiClient.delete(`/projects/${projectId}/env/${varId}`),
};

export type DomainKind = 'pi' | 'pinet' | 'custom';
export type DomainPropagationStatus = 'verified' | 'pending' | 'misconfigured' | 'unset';
export type DnsRecordMatch = 'match' | 'missing' | 'mismatch' | 'unchecked';
export type TlsState = 'ready' | 'not_ready' | 'unknown' | 'unchecked';

export interface RequiredDnsRecord {
  type: 'CNAME' | 'A' | 'TXT';
  host: string;
  value: string;
  purpose: string;
}

export interface HostnameStepState {
  key: 'cname' | 'txt' | 'tls';
  label: string;
  state: 'pending' | 'complete' | 'error';
  detail: string;
}

export interface CustomHostname {
  id: string;
  hostname: string;
  status: string;
  sslStatus: string | null;
  verificationTxtName: string | null;
  verificationTxtValue: string | null;
  cnameTarget: string | null;
  validationErrors: string[];
  lastSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
  httpsActive: boolean;
  dnsRecords: DnsRecordInstruction[];
  steps: HostnameStepState[];
  troubleshooting: string[];
}

export interface CustomHostnameListResponse {
  configured: boolean;
  configuration: {
    configured: boolean;
    missing: string[];
    fallbackOrigin: string | null;
    sslMethod: 'txt' | 'http';
    message: string | null;
  };
  hostnames: CustomHostname[];
}

export interface ObservedDnsRecord {
  type: 'CNAME' | 'A' | 'TXT';
  host: string;
  expected: string;
  observed: string[];
  match: DnsRecordMatch;
}

export interface DomainStatusResult {
  hostname: string | null;
  kind: DomainKind | null;
  status: DomainPropagationStatus;
  lastCheckedAt: string | null;
  requiredRecords: RequiredDnsRecord[];
  observedRecords: ObservedDnsRecord[];
  tls: { state: TlsState; detail: string };
  troubleshooting: string[];
  checkIncomplete: boolean;
  incompleteReason: string | null;
  cid: string | null;
  gatewayHost: string;
}

export const projectDomainsApi = {
  status: (projectId: string) =>
    apiClient.get<DomainStatusResult>(`/projects/${projectId}/domains/status`),
  check: (projectId: string, hostname?: string) =>
    apiClient.post<DomainStatusResult>(`/projects/${projectId}/domains/check`, hostname ? { hostname } : {}),
};

// Deployments
export interface DomainTarget {
  cid: string;
  gatewayUrl: string;
  ipfsPath: string;
  /** DNSLink TXT record value: `dnslink=/ipfs/<cid>`. */
  dnslink: string;
  /** REAL gateway check — true only if the gateway actually served the CID. */
  served: boolean;
  /** Check was inconclusive (rate-limited / unreachable), not a definitive "down". */
  indeterminate: boolean;
  gatewayStatus: number | null;
  reason?: string;
  checkedAt: string;
}

export const deploymentsApi = {
  deploy: (formData: FormData) =>
    apiClient.post('/deployments', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 120000,
    }),
  get: (id: string) => apiClient.get(`/deployments/${id}`),
  listByProject: (projectId: string) =>
    apiClient.get(`/deployments/project/${projectId}`),
  rollback: (deploymentId: string) =>
    apiClient.post(`/deployments/${deploymentId}/rollback`),
  // Exact .pi target values + a REAL gateway-serves-CID verification.
  domainTarget: (deploymentId: string) =>
    apiClient.get<DomainTarget>(`/deployments/${deploymentId}/domain-target`, {
      timeout: 30000,
    }),
  logs: (
    deploymentId: string,
    params?: { level?: LogLevel; q?: string; cursor?: number; limit?: number },
  ) =>
    apiClient.get<DeploymentLogsPayload>(`/deployments/${deploymentId}/logs`, {
      params,
    }),
  downloadLogs: (deploymentId: string) =>
    apiClient.get(`/deployments/${deploymentId}/logs/download`, {
      responseType: 'blob',
      timeout: 30000,
    }),
};

export type RouteDomainKind = 'PINET' | 'PI' | 'CUSTOM';

export type DnslinkStatus =
  | 'UNCHECKED'
  | 'VERIFIED'
  | 'MISMATCH'
  | 'NOT_PUBLISHED'
  | 'INDETERMINATE'
  | 'NOT_PUBLIC'
  | 'NO_CID';

export interface DomainBinding {
  id: string;
  hostname: string;
  kind: RouteDomainKind;
  expectedCid: string | null;
  dnslink: string | null;
  recordName: string;
  verificationStatus: DnslinkStatus;
  verificationDetail: string | null;
  verifiedAt: string | null;
  dnsPublished: boolean;
}

export interface ProjectRouting {
  projectId: string;
  subdomain: { slug: string; hostname: string; url: string } | null;
  suggestedSlug: string | null;
  gatewayUrl: string | null;
  cid: string | null;
  dnslink: string | null;
  dnsPublishAvailable: boolean;
  dnsPublishDetail: string;
  bindings: DomainBinding[];
}

export interface PublishOutcome {
  published: boolean;
  hostname: string;
  dnslink: string | null;
  recordName: string;
  recordId?: string;
  reason?: string;
  missing?: string[];
}

export const domainsApi = {
  routing: (projectId: string) =>
    apiClient.get<ProjectRouting>(`/domains/projects/${projectId}/routing`),
  claimSubdomain: (projectId: string, slug?: string) =>
    apiClient.post<{ subdomain: { slug: string; hostname: string; url: string }; created: boolean; note: string }>(
      '/domains/subdomain/claim',
      { projectId, slug },
    ),
  releaseSubdomain: (projectId: string) =>
    apiClient.delete(`/domains/subdomain/${projectId}`),
  saveBinding: (projectId: string, hostname: string) =>
    apiClient.post<{ binding: DomainBinding; note: string }>('/domains/bindings', { projectId, hostname }),
  removeBinding: (id: string) => apiClient.delete(`/domains/bindings/${id}`),
  verifyBinding: (id: string) =>
    apiClient.post<{ binding: DomainBinding }>(`/domains/bindings/${id}/verify`, {}, { timeout: 30000 }),
  publishBinding: (id: string) =>
    apiClient.post<PublishOutcome>(`/domains/bindings/${id}/publish`, {}, { timeout: 30000 }),
};

// Subscriptions
export const subscriptionsApi = {
  current: () => apiClient.get('/subscriptions/current'),
  approvePayment: (paymentId: string, env: PiEnv) =>
    apiClient.post('/subscriptions/payments/approve', { paymentId, env }),
  completePayment: (paymentId: string, txid: string, amount: number, env: PiEnv) =>
    apiClient.post('/subscriptions/payments/complete', { paymentId, txid, amount, env }),
  cancel: () => apiClient.post('/subscriptions/cancel'),
};

// Billing — dollar-pegged Pi pricing (display + per-purchase quotes)
export interface PublicPlanPricing {
  /** Catalog plan key (BUILDER / PRO / TIER4). */
  key: string;
  label: string;
  /** Monthly dollar anchor in integer US cents. */
  usdCents: number;
  /** Live Pi to charge for one month at the current rate. */
  quotedPiAmount: number;
}

export interface PublicPricing {
  currency: string;
  bufferBps: number;
  /** Live Pi/USD rate this snapshot was priced at. */
  piUsd: number;
  source: string;
  observedAt: string;
  /** True when the Pi amounts are a cached/preview/fallback estimate. */
  isEstimate?: boolean;
  attribution?: string;
  custody?: string;
  plans: PublicPlanPricing[];
}

/**
 * A short-lived, server-created priced offer. `quotedPiAmount` / `piUsdRate`
 * arrive as decimal STRINGS (Prisma Decimal) — coerce with Number() before math.
 */
export interface BillingQuote {
  id: string;
  plan: string;
  dollarCents: number;
  overageCents: number;
  piUsdRate: string;
  quotedPiAmount: string;
  source: string;
  isEstimate?: boolean;
  env: PiEnv;
  expiresAt: string;
}

export const billingApi = {
  // PUBLIC display pricing. Short timeout so a hung feed cannot stall the page.
  // The server returns HTTP 200 with a flagged estimate when the live rate is down.
  pricing: () => apiClient.get<PublicPricing>('/billing/pricing', { timeout: 8000 }),
  // Authed: mint a fresh priced quote for one plan, fetched at tap time.
  quote: (plan: string, env: PiEnv) =>
    apiClient.post<{ quote: BillingQuote }>('/billing/quote', { plan, env }),
  checkoutProvider: () =>
    apiClient.get<{ provider: 'pipeg' | 'pi-wallet'; fallback: boolean }>('/billing/checkout-provider'),
  checkout: (quoteId: string, env: PiEnv) =>
    apiClient.post<{
      provider: 'pipeg' | 'pi-wallet';
      fallback: boolean;
      checkoutId?: string;
      checkoutUrl?: string;
    }>('/billing/checkout', { quoteId, env }),
  creditPacks: () => apiClient.get<{ packs: CreditPack[] }>('/billing/credit-packs'),
  approveCreditPayment: (paymentId: string, env: PiEnv) =>
    apiClient.post('/billing/credits/payments/approve', { paymentId, env }),
  completeCreditPayment: (paymentId: string, txid: string, env: PiEnv) =>
    apiClient.post('/billing/credits/payments/complete', { paymentId, txid, env }),
  requestRefund: (reason: string) =>
    apiClient.post<{ ticket: { id: string; subject: string; status: string } }>(
      '/billing/refund-requests',
      { reason },
    ),
};

// Payments (incomplete payment recovery)
export const paymentsApi = {
  verify: (paymentId: string, env: PiEnv) =>
    apiClient.post('/payments/verify', { paymentId, env }),
};

// PiRC2 recurring subscriptions
export interface BillingEvent {
  id: string;
  type: string;
  status: string;
  amount: string | null;
  txId: string | null;
  message: string | null;
  createdAt: string;
}

export interface PiSubscription {
  id: string;
  tier: string;
  status: string;
  subscriberAddress: string | null;
  contractId: string | null;
  approvalTxId: string | null;
  currency: string;
  amountPerCycle: string;
  allowanceTotal: string;
  allowanceRemaining: string;
  intervalDays: number;
  cyclesAuthorized: number;
  cyclesBilled: number;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  nextBillingAt: string | null;
  createdAt: string;
  events: BillingEvent[];
}

export interface SubscribeParams {
  approvalTxId: string;
  subscriberAddress: string;
  amountPerCycle?: number;
  intervalDays?: number;
  cyclesAuthorized?: number;
}

export const pirc2Api = {
  current: () =>
    apiClient.get<{ subscription: PiSubscription | null }>(
      '/subscriptions/pirc2/current',
    ),
  subscribe: (params: SubscribeParams) =>
    apiClient.post<{ subscription: PiSubscription }>(
      '/subscriptions/pirc2/subscribe',
      params,
    ),
  cancel: () => apiClient.post('/subscriptions/pirc2/cancel'),
};

export interface IntegrationStatus {
  pi: boolean;
  pinata: boolean;
  cloudflare?: boolean;
  defaultHostingEngine?: 'cloudflare';
  /** True when the server has a dedicated IPFS gateway configured. Without it,
   *  live links fall back to the public gateway, which blocks website HTML. */
  dedicatedGateway: boolean;
  database: boolean;
  pirc2: boolean;
}

/**
 * Sanitized health of the backend provider that runs per-app backends. The
 * server NEVER reveals which provider this is — only a generic operational/
 * outage state + a safe, user-facing message.
 */
export interface BackendProviderHealth {
  /** true = up, false = outage, null = not actively monitored. */
  operational: boolean | null;
  state: 'operational' | 'outage' | 'unknown';
  message: string;
}

export interface SystemStatus {
  integrations: IntegrationStatus;
  backendProvider: BackendProviderHealth;
  timestamp: string;
}

// System status — which external integrations are available on the server plus
// the sanitized backend-provider health. Public (no auth); polled by the banner.
export const statusApi = {
  get: () => apiClient.get<SystemStatus>('/status'),
};

// Invoices
export interface Invoice {
  id: string;
  plan: string;
  status: string;
  currency: string;
  subscriptionCents: number;
  overageCents: number;
  overageSource: string;
  totalCents: number;
  cycleStart: string;
  cycleEnd: string;
  dueAt: string;
  graceUntil: string;
  paidAt: string | null;
  createdAt: string;
}

export const invoicesApi = {
  list: () => apiClient.get<{ invoices: Invoice[] }>('/invoices'),
  get: (id: string) => apiClient.get<{ invoice: Invoice }>(`/invoices/${id}`),
};

// Notifications
export interface AppNotification {
  id: string;
  type: string;
  message: string;
  invoiceId: string | null;
  readAt: string | null;
  createdAt: string;
}

export const notificationsApi = {
  list: () => apiClient.get<{ notifications: AppNotification[] }>('/notifications'),
  markRead: (id: string) => apiClient.post(`/notifications/${id}/read`),
  markAllRead: () => apiClient.post('/notifications/read-all'),
};

/**
 * Extract a human-readable error message from an Axios error response.
 * Falls back to `fallback` when the response has no structured error field.
 */
export interface FullstackFileManifestEntry {
  path: string;
  bytes: number;
}

export interface FullstackTemplateCard {
  slug: string;
  name: string;
  summary: string;
  tables: string[];
  badges: string[];
  schemaPreview: string;
  files: FullstackFileManifestEntry[];
}

export const fullstackTemplatesApi = {
  list: () => apiClient.get<{ templates: FullstackTemplateCard[] }>('/templates/fullstack'),
  preview: (slug: string) =>
    apiClient.get<string>(`/templates/fullstack/${slug}/preview`, {
      responseType: 'text',
      headers: { Accept: 'text/html' },
      transformResponse: [(data) => data],
    }),
  scaffold: (slug: string, data: { name?: string }) =>
    apiClient.post<{
      project: { id: string; name: string };
      template: { slug: string; name: string; files: FullstackFileManifestEntry[] };
      stage: { stageId: string; previewPath: string; fileCount: number; totalBytes: number };
      nextSteps: string[];
    }>(`/templates/fullstack/${slug}/scaffold`, data),
};

export function extractApiError(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'response' in err) {
    const data = (err as { response?: { data?: unknown } }).response?.data;
    if (data && typeof data === 'object' && 'error' in data) {
      const msg = (data as { error?: unknown }).error;
      if (typeof msg === 'string' && msg.length > 0) return msg;
    }
  }
  return fallback;
}

// ── Support & Feedback Hub ─────────────────────────────────────────────────
export type FeedbackCategory =
  | 'Feature Request'
  | 'Hosting & Edge'
  | 'Pi Payments'
  | 'Bug Report'
  | 'Templates';

export interface FeedbackItem {
  id: string;
  title: string;
  category: FeedbackCategory;
  description: string;
  authorUsername: string;
  votes: number;
  upvoted: boolean;
  status: 'open' | 'planned' | 'in_progress' | 'shipped';
  createdAt: string;
}

export interface SupportHealth {
  edge: { status: string; label: string; latencyMs: number };
  pegpay: { status: string; label: string; source: string; isEstimate: boolean; attribution: string };
  piAuth: { status: string; label: string };
  checkedAt: string;
}

function getClientVoterId(): string {
  try {
    const key = 'cherri_feedback_voter_id';
    const existing = window.localStorage.getItem(key);
    if (existing) return existing;
    const created = 'v_' + Math.random().toString(36).slice(2, 12);
    window.localStorage.setItem(key, created);
    return created;
  } catch {
    return 'v_session';
  }
}

export const supportHubApi = {
  health: () => apiClient.get<SupportHealth>('/support/health', { timeout: 6000 }),
  listFeedback: (category?: string) =>
    apiClient.get<{ categories: FeedbackCategory[]; items: FeedbackItem[] }>('/support/feedback', {
      params: category && category !== 'All' ? { category, voterId: getClientVoterId() } : { voterId: getClientVoterId() },
      headers: { 'x-voter-id': getClientVoterId() },
    }),
  createFeedback: (payload: { title: string; category: FeedbackCategory; description: string }) =>
    apiClient.post<{ item: FeedbackItem }>('/support/feedback', payload, {
      headers: { 'x-voter-id': getClientVoterId() },
    }),
  upvoteFeedback: (id: string) =>
    apiClient.post<{ item: FeedbackItem }>(
      '/support/feedback/' + encodeURIComponent(id) + '/upvote',
      { voterId: getClientVoterId() },
      { headers: { 'x-voter-id': getClientVoterId() } },
    ),
};

export interface PegPayQuote {
  plan: string;
  label: string;
  months: number;
  quotedPiAmount: number;
  piUsdRate: number;
  source: string;
  isEstimate: boolean;
  observedAt: string;
  attribution: string;
  custody: string;
}

export const pegpayApi = {
  quote: (plan: string, months: 1 | 12 = 1) =>
    apiClient.get<PegPayQuote>('/pegpay/quote', { params: { plan, months } }),
  checkout: (plan: string, months: 1 | 12 = 1) =>
    apiClient.post<{
      orderId: string;
      plan: string;
      label: string;
      months: number;
      quotedPiAmount: number;
      status: string;
      attribution: string;
      custody: string;
    }>('/pegpay/checkout', { plan, months }),
};
