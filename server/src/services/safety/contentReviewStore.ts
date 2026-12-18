/**
 * Persistence for the operator review queue.
 *
 * The in-memory store is the test double and the behavior contract.
 * The Prisma store is what production uses. Both apply the same conditional
 * transitions: approve/reject only land when the row is still PENDING.
 */

import crypto from 'crypto';
import { prisma } from '../../utils/prismaClient';
import {
  ContentReviewError,
  type ContentReviewStatus,
  type ReviewAction,
  type ReviewQueueStatus,
  approvedNotification,
  pendingNotification,
  rejectedNotification,
  summarizeFindings,
} from './contentReviewPolicy';

export interface ReviewFinding {
  type: string;
  description: string;
  severity: 'info' | 'warning' | 'critical';
  file?: string;
  detail?: string;
}

export interface ReviewEventRecord {
  id: string;
  deploymentId: string;
  action: ReviewAction;
  actorPiUserId: string | null;
  note: string | null;
  createdAt: Date;
}

export interface ReviewRecord {
  deploymentId: string;
  projectId: string;
  projectName: string;
  ownerUserId: string;
  ownerUsername: string;
  ownerPiUserId: string;
  deploymentStatus: string;
  reviewStatus: ContentReviewStatus;
  scanVerdict: string | null;
  findings: ReviewFinding[];
  rejectionReason: string | null;
  reviewedByPiUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  sizeBytes: string;
  events: ReviewEventRecord[];
}

export interface FlagDeploymentInput {
  deploymentId: string;
  projectId: string;
  projectName: string;
  ownerUserId: string;
  ownerUsername: string;
  ownerPiUserId: string;
  verdict: string;
  findings: ReviewFinding[];
  sizeBytes?: string;
}

export interface ContentReviewStore {
  flag(input: FlagDeploymentInput): Promise<ReviewRecord>;
  get(deploymentId: string): Promise<ReviewRecord | null>;
  list(query: {
    status: ReviewQueueStatus;
    page: number;
    pageSize: number;
  }): Promise<{ items: ReviewRecord[]; total: number }>;
  markApproved(input: { deploymentId: string; actorPiUserId: string }): Promise<ReviewRecord | null>;
  markRejected(input: {
    deploymentId: string;
    actorPiUserId: string;
    reason: string;
  }): Promise<ReviewRecord | null>;
  recordPublishFailure(input: {
    deploymentId: string;
    actorPiUserId: string;
    note: string;
  }): Promise<ReviewRecord | null>;
}

const FINDING_CAP = 40;

export function normalizeFindings(raw: unknown): ReviewFinding[] {
  if (!Array.isArray(raw)) return [];
  const out: ReviewFinding[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    if (typeof f.type !== 'string' || typeof f.description !== 'string') continue;
    const severity =
      f.severity === 'info' || f.severity === 'warning' || f.severity === 'critical'
        ? f.severity
        : 'warning';
    out.push({
      type: f.type,
      description: f.description,
      severity,
      ...(typeof f.file === 'string' ? { file: f.file } : {}),
      ...(typeof f.detail === 'string' ? { detail: f.detail } : {}),
    });
    if (out.length >= FINDING_CAP) break;
  }
  return out;
}

export function parseFindings(raw: string | null | undefined): ReviewFinding[] {
  if (!raw) return [];
  try {
    return normalizeFindings(JSON.parse(raw));
  } catch {
    return [];
  }
}

function cloneRecord(record: ReviewRecord): ReviewRecord {
  return {
    ...record,
    findings: record.findings.map((f) => ({ ...f })),
    events: record.events.map((e) => ({ ...e })),
    reviewedAt: record.reviewedAt ? new Date(record.reviewedAt) : null,
    createdAt: new Date(record.createdAt),
    updatedAt: new Date(record.updatedAt),
  };
}

export class InMemoryContentReviewStore implements ContentReviewStore {
  private readonly rows = new Map<string, ReviewRecord>();
  readonly notifications: { userId: string; type: string; message: string }[] = [];

  /** Test seam: deployment status can move (a real publish writes ACTIVE) without a decision. */
  setDeploymentStatus(deploymentId: string, deploymentStatus: string): void {
    const row = this.rows.get(deploymentId);
    if (!row) throw new Error(`No review row ${deploymentId}`);
    row.deploymentStatus = deploymentStatus;
  }

  async flag(input: FlagDeploymentInput): Promise<ReviewRecord> {
    const existing = this.rows.get(input.deploymentId);
    if (existing && existing.reviewStatus !== 'NONE') {
      throw new ContentReviewError(
        'This deployment is already in review.',
        409,
        'invalid_transition',
      );
    }
    const now = new Date();
    const findings = normalizeFindings(input.findings);
    const record: ReviewRecord = {
      deploymentId: input.deploymentId,
      projectId: input.projectId,
      projectName: input.projectName,
      ownerUserId: input.ownerUserId,
      ownerUsername: input.ownerUsername,
      ownerPiUserId: input.ownerPiUserId,
      deploymentStatus: 'PENDING_REVIEW',
      reviewStatus: 'PENDING',
      scanVerdict: input.verdict,
      findings,
      rejectionReason: null,
      reviewedByPiUserId: null,
      reviewedAt: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      sizeBytes: input.sizeBytes ?? '0',
      events: [
        {
          id: crypto.randomUUID(),
          deploymentId: input.deploymentId,
          action: 'FLAGGED',
          actorPiUserId: null,
          note: summarizeFindings(findings),
          createdAt: now,
        },
      ],
    };
    this.rows.set(record.deploymentId, record);
    this.notifications.push({
      userId: input.ownerUserId,
      type: 'SITE_PENDING_REVIEW',
      message: pendingNotification(input.projectName),
    });
    return cloneRecord(record);
  }

  async get(deploymentId: string): Promise<ReviewRecord | null> {
    const row = this.rows.get(deploymentId);
    if (!row || row.reviewStatus === 'NONE') return null;
    return cloneRecord(row);
  }

  async list(query: {
    status: ReviewQueueStatus;
    page: number;
    pageSize: number;
  }): Promise<{ items: ReviewRecord[]; total: number }> {
    const matched = [...this.rows.values()]
      .filter((row) => row.reviewStatus === query.status)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const start = (query.page - 1) * query.pageSize;
    return {
      total: matched.length,
      items: matched.slice(start, start + query.pageSize).map(cloneRecord),
    };
  }

  async markApproved(input: {
    deploymentId: string;
    actorPiUserId: string;
  }): Promise<ReviewRecord | null> {
    const row = this.rows.get(input.deploymentId);
    if (!row || row.reviewStatus !== 'PENDING') return null;
    const now = new Date();
    row.reviewStatus = 'APPROVED';
    row.deploymentStatus = 'ACTIVE';
    row.reviewedByPiUserId = input.actorPiUserId;
    row.reviewedAt = now;
    row.rejectionReason = null;
    row.updatedAt = now;
    row.events.push({
      id: crypto.randomUUID(),
      deploymentId: row.deploymentId,
      action: 'APPROVED',
      actorPiUserId: input.actorPiUserId,
      note: 'Operator approved this site for publication.',
      createdAt: now,
    });
    this.notifications.push({
      userId: row.ownerUserId,
      type: 'SITE_REVIEW_APPROVED',
      message: approvedNotification(row.projectName),
    });
    return cloneRecord(row);
  }

  async markRejected(input: {
    deploymentId: string;
    actorPiUserId: string;
    reason: string;
  }): Promise<ReviewRecord | null> {
    const row = this.rows.get(input.deploymentId);
    if (!row || row.reviewStatus !== 'PENDING') return null;
    const now = new Date();
    row.reviewStatus = 'REJECTED';
    row.deploymentStatus = 'REJECTED';
    row.reviewedByPiUserId = input.actorPiUserId;
    row.reviewedAt = now;
    row.rejectionReason = input.reason;
    row.updatedAt = now;
    row.events.push({
      id: crypto.randomUUID(),
      deploymentId: row.deploymentId,
      action: 'REJECTED',
      actorPiUserId: input.actorPiUserId,
      note: input.reason,
      createdAt: now,
    });
    this.notifications.push({
      userId: row.ownerUserId,
      type: 'SITE_REVIEW_REJECTED',
      message: rejectedNotification(row.projectName, input.reason),
    });
    return cloneRecord(row);
  }

  async recordPublishFailure(input: {
    deploymentId: string;
    actorPiUserId: string;
    note: string;
  }): Promise<ReviewRecord | null> {
    const row = this.rows.get(input.deploymentId);
    if (!row || row.reviewStatus !== 'PENDING') return null;
    const now = new Date();
    row.deploymentStatus = 'PENDING_REVIEW';
    row.updatedAt = now;
    row.events.push({
      id: crypto.randomUUID(),
      deploymentId: row.deploymentId,
      action: 'PUBLISH_FAILED',
      actorPiUserId: input.actorPiUserId,
      note: input.note,
      createdAt: now,
    });
    return cloneRecord(row);
  }
}

type DeploymentWithOwner = {
  id: string;
  projectId: string;
  status: string;
  size: bigint;
  contentReviewStatus: string;
  contentScanVerdict: string | null;
  contentScanFindings: string | null;
  rejectionReason: string | null;
  reviewedByPiUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  project: {
    id: string;
    name: string;
    user: { id: string; username: string; piUserId: string };
  };
  reviewEvents: {
    id: string;
    deploymentId: string;
    action: string;
    actorPiUserId: string | null;
    note: string | null;
    createdAt: Date;
  }[];
};

function asReviewStatus(value: string): ContentReviewStatus {
  if (value === 'PENDING' || value === 'APPROVED' || value === 'REJECTED' || value === 'NONE') {
    return value;
  }
  return 'NONE';
}

function asAction(value: string): ReviewAction {
  if (
    value === 'FLAGGED' ||
    value === 'APPROVED' ||
    value === 'REJECTED' ||
    value === 'PUBLISH_FAILED'
  ) {
    return value;
  }
  return 'FLAGGED';
}

function toRecord(row: DeploymentWithOwner): ReviewRecord {
  return {
    deploymentId: row.id,
    projectId: row.projectId,
    projectName: row.project.name,
    ownerUserId: row.project.user.id,
    ownerUsername: row.project.user.username,
    ownerPiUserId: row.project.user.piUserId,
    deploymentStatus: row.status,
    reviewStatus: asReviewStatus(row.contentReviewStatus),
    scanVerdict: row.contentScanVerdict,
    findings: parseFindings(row.contentScanFindings),
    rejectionReason: row.rejectionReason,
    reviewedByPiUserId: row.reviewedByPiUserId,
    reviewedAt: row.reviewedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    sizeBytes: row.size.toString(),
    events: [...row.reviewEvents]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((event) => ({
        id: event.id,
        deploymentId: event.deploymentId,
        action: asAction(event.action),
        actorPiUserId: event.actorPiUserId,
        note: event.note,
        createdAt: event.createdAt,
      })),
  };
}

const reviewInclude = {
  project: {
    include: {
      user: { select: { id: true, username: true, piUserId: true } },
    },
  },
  reviewEvents: { orderBy: { createdAt: 'asc' as const } },
};

export class PrismaContentReviewStore implements ContentReviewStore {
  async flag(input: FlagDeploymentInput): Promise<ReviewRecord> {
    return prisma.$transaction(async (tx) => {
      const existing = await tx.deployment.findUnique({
        where: { id: input.deploymentId },
        include: reviewInclude,
      });
      if (!existing) {
        throw new ContentReviewError('Deployment not found.', 404, 'not_found');
      }
      if (existing.contentReviewStatus !== 'NONE') {
        throw new ContentReviewError(
          'This deployment is already in review.',
          409,
          'invalid_transition',
        );
      }
      const findings = normalizeFindings(input.findings);
      await tx.deployment.update({
        where: { id: existing.id },
        data: {
          status: 'PENDING_REVIEW',
          contentReviewStatus: 'PENDING',
          contentScanVerdict: input.verdict,
          contentScanFindings: JSON.stringify(findings),
          failureReason: null,
          rejectionReason: null,
        },
      });
      await tx.contentReviewEvent.create({
        data: {
          deploymentId: existing.id,
          action: 'FLAGGED',
          actorPiUserId: null,
          note: summarizeFindings(findings),
        },
      });
      await tx.notification.create({
        data: {
          userId: existing.project.user.id,
          type: 'SITE_PENDING_REVIEW',
          message: pendingNotification(existing.project.name),
        },
      });
      const reloaded = await tx.deployment.findUniqueOrThrow({
        where: { id: existing.id },
        include: reviewInclude,
      });
      return toRecord(reloaded);
    });
  }

  async get(deploymentId: string): Promise<ReviewRecord | null> {
    const row = await prisma.deployment.findUnique({
      where: { id: deploymentId },
      include: reviewInclude,
    });
    if (!row || row.contentReviewStatus === 'NONE') return null;
    return toRecord(row);
  }

  async list(query: {
    status: ReviewQueueStatus;
    page: number;
    pageSize: number;
  }): Promise<{ items: ReviewRecord[]; total: number }> {
    const where = { contentReviewStatus: query.status };
    const [total, rows] = await Promise.all([
      prisma.deployment.count({ where }),
      prisma.deployment.findMany({
        where,
        include: reviewInclude,
        orderBy: { updatedAt: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return { total, items: rows.map(toRecord) };
  }

  async markApproved(input: {
    deploymentId: string;
    actorPiUserId: string;
  }): Promise<ReviewRecord | null> {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.deployment.updateMany({
        where: { id: input.deploymentId, contentReviewStatus: 'PENDING' },
        data: {
          status: 'ACTIVE',
          contentReviewStatus: 'APPROVED',
          reviewedByPiUserId: input.actorPiUserId,
          reviewedAt: new Date(),
          rejectionReason: null,
          failureReason: null,
        },
      });
      if (updated.count !== 1) return null;
      const row = await tx.deployment.findUniqueOrThrow({
        where: { id: input.deploymentId },
        include: reviewInclude,
      });
      await tx.contentReviewEvent.create({
        data: {
          deploymentId: row.id,
          action: 'APPROVED',
          actorPiUserId: input.actorPiUserId,
          note: 'Operator approved this site for publication.',
        },
      });
      await tx.notification.create({
        data: {
          userId: row.project.user.id,
          type: 'SITE_REVIEW_APPROVED',
          message: approvedNotification(row.project.name),
        },
      });
      const reloaded = await tx.deployment.findUniqueOrThrow({
        where: { id: row.id },
        include: reviewInclude,
      });
      return toRecord(reloaded);
    });
  }

  async markRejected(input: {
    deploymentId: string;
    actorPiUserId: string;
    reason: string;
  }): Promise<ReviewRecord | null> {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.deployment.updateMany({
        where: { id: input.deploymentId, contentReviewStatus: 'PENDING' },
        data: {
          status: 'REJECTED',
          contentReviewStatus: 'REJECTED',
          reviewedByPiUserId: input.actorPiUserId,
          reviewedAt: new Date(),
          rejectionReason: input.reason,
          failureReason: null,
        },
      });
      if (updated.count !== 1) return null;
      const row = await tx.deployment.findUniqueOrThrow({
        where: { id: input.deploymentId },
        include: reviewInclude,
      });
      await tx.contentReviewEvent.create({
        data: {
          deploymentId: row.id,
          action: 'REJECTED',
          actorPiUserId: input.actorPiUserId,
          note: input.reason,
        },
      });
      await tx.notification.create({
        data: {
          userId: row.project.user.id,
          type: 'SITE_REVIEW_REJECTED',
          message: rejectedNotification(row.project.name, input.reason),
        },
      });
      const reloaded = await tx.deployment.findUniqueOrThrow({
        where: { id: row.id },
        include: reviewInclude,
      });
      return toRecord(reloaded);
    });
  }

  async recordPublishFailure(input: {
    deploymentId: string;
    actorPiUserId: string;
    note: string;
  }): Promise<ReviewRecord | null> {
    return prisma.$transaction(async (tx) => {
      const updated = await tx.deployment.updateMany({
        where: { id: input.deploymentId, contentReviewStatus: 'PENDING' },
        data: {
          status: 'PENDING_REVIEW',
          failureReason: null,
        },
      });
      if (updated.count !== 1) return null;
      await tx.contentReviewEvent.create({
        data: {
          deploymentId: input.deploymentId,
          action: 'PUBLISH_FAILED',
          actorPiUserId: input.actorPiUserId,
          note: input.note,
        },
      });
      const reloaded = await tx.deployment.findUniqueOrThrow({
        where: { id: input.deploymentId },
        include: reviewInclude,
      });
      return toRecord(reloaded);
    });
  }
}

export const prismaContentReviewStore = new PrismaContentReviewStore();
