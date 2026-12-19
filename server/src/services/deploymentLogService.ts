/**
 * Persist and query structured deployment timeline steps + log lines.
 *
 * Every pin/publish writes real steps (`queued` → `live` / `failed`) with
 * timestamps and durations. Log reads support level filters, keyword search,
 * and a monotonic `seq` cursor so the UI can poll without re-fetching history.
 */
import { prisma } from '../utils/prismaClient';
import { resolveProjectAccess } from './projectAccess';

export const TIMELINE_STEPS = [
  'queued',
  'validating',
  'building',
  'uploading',
  'publishing',
  'live',
  'failed',
] as const;

export type TimelineStepName = (typeof TIMELINE_STEPS)[number];
export type TimelineStepStatus = 'pending' | 'running' | 'succeeded' | 'failed' | 'skipped';
export type LogLevel = 'info' | 'warn' | 'error';

const STEP_ORDER: Record<TimelineStepName, number> = {
  queued: 0,
  validating: 1,
  building: 2,
  uploading: 3,
  publishing: 4,
  live: 5,
  failed: 6,
};

const LOG_LEVELS = new Set<LogLevel>(['info', 'warn', 'error']);

export class DeploymentLogError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'DeploymentLogError';
    this.status = status;
  }
}

export interface TimelineStepView {
  step: TimelineStepName;
  status: TimelineStepStatus;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  detail: string | null;
}

export interface LogLineView {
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
  timeline: TimelineStepView[];
  lines: LogLineView[];
  nextCursor: number | null;
  totalLines: number;
}

function durationBetween(startedAt: Date | null, finishedAt: Date): number | null {
  if (!startedAt) return null;
  return Math.max(0, finishedAt.getTime() - startedAt.getTime());
}

async function nextSeq(deploymentId: string): Promise<number> {
  const last = await prisma.deploymentLogLine.findFirst({
    where: { deploymentId },
    orderBy: { seq: 'desc' },
    select: { seq: true },
  });
  return (last?.seq ?? 0) + 1;
}

/** Create the canonical pending timeline for a newly created deployment. */
export async function initDeploymentTimeline(
  deploymentId: string,
  opts: { skipBuilding?: boolean } = {},
): Promise<void> {
  const now = new Date();
  await prisma.deployment.update({
    where: { id: deploymentId },
    data: { startedAt: now },
  });

  await prisma.deploymentTimelineStep.createMany({
    data: TIMELINE_STEPS.filter((step) => step !== 'failed').map((step) => ({
      deploymentId,
      step,
      status:
        step === 'queued'
          ? 'running'
          : step === 'building' && opts.skipBuilding
            ? 'skipped'
            : 'pending',
      startedAt: step === 'queued' ? now : null,
      finishedAt: step === 'building' && opts.skipBuilding ? now : null,
      durationMs: step === 'building' && opts.skipBuilding ? 0 : null,
      detail:
        step === 'building' && opts.skipBuilding
          ? 'No server-side build was needed for this upload.'
          : null,
      sortOrder: STEP_ORDER[step],
    })),
  });

  await appendLog(deploymentId, {
    level: 'info',
    step: 'queued',
    message: 'Deployment queued.',
  });
}

export async function appendLog(
  deploymentId: string,
  entry: { level: LogLevel; message: string; step?: string | null },
): Promise<void> {
  const seq = await nextSeq(deploymentId);
  await prisma.deploymentLogLine.create({
    data: {
      deploymentId,
      seq,
      level: entry.level,
      message: entry.message,
      step: entry.step ?? null,
    },
  });
}

export async function appendLogLines(
  deploymentId: string,
  lines: Array<{ level?: LogLevel; message: string; step?: string | null }>,
): Promise<void> {
  for (const line of lines) {
    const message = line.message.trimEnd();
    if (!message) continue;
    await appendLog(deploymentId, {
      level: line.level ?? 'info',
      message,
      step: line.step,
    });
  }
}

export async function startStep(
  deploymentId: string,
  step: TimelineStepName,
  detail?: string,
): Promise<void> {
  const now = new Date();
  if (step !== 'queued') {
    await completeStep(deploymentId, 'queued');
  }
  await prisma.deploymentTimelineStep.updateMany({
    where: { deploymentId, step },
    data: {
      status: 'running',
      startedAt: now,
      finishedAt: null,
      durationMs: null,
      detail: detail ?? null,
    },
  });
  await appendLog(deploymentId, {
    level: 'info',
    step,
    message: detail ?? `${capitalize(step)} started.`,
  });
}

export async function completeStep(
  deploymentId: string,
  step: TimelineStepName,
  detail?: string,
): Promise<void> {
  const existing = await prisma.deploymentTimelineStep.findUnique({
    where: { deploymentId_step: { deploymentId, step } },
  });
  if (!existing || existing.status === 'succeeded' || existing.status === 'skipped') {
    return;
  }
  const now = new Date();
  await prisma.deploymentTimelineStep.update({
    where: { id: existing.id },
    data: {
      status: 'succeeded',
      startedAt: existing.startedAt ?? now,
      finishedAt: now,
      durationMs: durationBetween(existing.startedAt ?? now, now),
      detail: detail ?? existing.detail,
    },
  });
}

export async function skipStep(
  deploymentId: string,
  step: TimelineStepName,
  detail: string,
): Promise<void> {
  const now = new Date();
  await prisma.deploymentTimelineStep.updateMany({
    where: { deploymentId, step },
    data: {
      status: 'skipped',
      startedAt: now,
      finishedAt: now,
      durationMs: 0,
      detail,
    },
  });
}

export async function failDeploymentTimeline(
  deploymentId: string,
  failedStep: TimelineStepName,
  reason: string,
): Promise<void> {
  const now = new Date();
  const running = await prisma.deploymentTimelineStep.findFirst({
    where: { deploymentId, status: 'running' },
  });
  if (running) {
    await prisma.deploymentTimelineStep.update({
      where: { id: running.id },
      data: {
        status: 'failed',
        finishedAt: now,
        durationMs: durationBetween(running.startedAt, now),
        detail: reason,
      },
    });
  } else {
    await prisma.deploymentTimelineStep.updateMany({
      where: { deploymentId, step: failedStep },
      data: {
        status: 'failed',
        startedAt: now,
        finishedAt: now,
        durationMs: 0,
        detail: reason,
      },
    });
  }

  await prisma.deploymentTimelineStep.upsert({
    where: { deploymentId_step: { deploymentId, step: 'failed' } },
    create: {
      deploymentId,
      step: 'failed',
      status: 'failed',
      startedAt: now,
      finishedAt: now,
      durationMs: 0,
      detail: reason,
      sortOrder: STEP_ORDER.failed,
    },
    update: {
      status: 'failed',
      finishedAt: now,
      detail: reason,
    },
  });

  await appendLog(deploymentId, { level: 'error', step: failedStep, message: reason });

  const deployment = await prisma.deployment.findUnique({
    where: { id: deploymentId },
    select: { startedAt: true },
  });
  await prisma.deployment.update({
    where: { id: deploymentId },
    data: {
      finishedAt: now,
      durationMs: durationBetween(deployment?.startedAt ?? now, now),
    },
  });
}

export async function markDeploymentLive(deploymentId: string, detail?: string): Promise<void> {
  await completeStep(deploymentId, 'publishing');
  await startStep(deploymentId, 'live', detail ?? 'Site published.');
  await completeStep(deploymentId, 'live', detail ?? 'Site published.');
  const now = new Date();
  const deployment = await prisma.deployment.findUnique({
    where: { id: deploymentId },
    select: { startedAt: true },
  });
  await prisma.deployment.update({
    where: { id: deploymentId },
    data: {
      finishedAt: now,
      durationMs: durationBetween(deployment?.startedAt ?? now, now),
    },
  });
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function parseLogLevel(raw: unknown): LogLevel | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined;
  const level = raw.toLowerCase() as LogLevel;
  if (!LOG_LEVELS.has(level)) {
    throw new DeploymentLogError(400, 'Log level must be info, warn, or error.');
  }
  return level;
}

export async function assertDeploymentOwner(
  deploymentId: string,
  userId: string,
): Promise<{
  id: string;
  version: number;
  status: string;
  projectId: string;
}> {
  const deployment = await prisma.deployment.findFirst({
    where: { id: deploymentId },
    select: { id: true, version: true, status: true, projectId: true },
  });
  if (!deployment) {
    throw new DeploymentLogError(404, 'Deployment not found');
  }
  const access = await resolveProjectAccess(deployment.projectId, userId);
  if (!access) {
    throw new DeploymentLogError(404, 'Deployment not found');
  }
  return deployment;
}

export async function getDeploymentLogs(
  deploymentId: string,
  userId: string,
  query: { level?: unknown; q?: unknown; cursor?: unknown; limit?: unknown } = {},
): Promise<DeploymentLogsPayload> {
  const deployment = await assertDeploymentOwner(deploymentId, userId);
  const level = parseLogLevel(query.level);
  const search = typeof query.q === 'string' ? query.q.trim() : '';
  const cursor = Number.parseInt(String(query.cursor ?? '0'), 10);
  const afterSeq = Number.isFinite(cursor) && cursor > 0 ? cursor : 0;
  const limitRaw = Number.parseInt(String(query.limit ?? '500'), 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 1000) : 500;

  const where = {
    deploymentId,
    seq: { gt: afterSeq },
    ...(level ? { level } : {}),
    ...(search
      ? { message: { contains: search, mode: 'insensitive' as const } }
      : {}),
  };

  const [steps, lines, totalLines] = await Promise.all([
    prisma.deploymentTimelineStep.findMany({
      where: { deploymentId },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.deploymentLogLine.findMany({
      where,
      orderBy: { seq: 'asc' },
      take: limit,
    }),
    prisma.deploymentLogLine.count({ where: { deploymentId } }),
  ]);

  const last = lines[lines.length - 1];
  return {
    deploymentId,
    version: deployment.version,
    status: deployment.status,
    timeline: steps.map((step) => ({
      step: step.step as TimelineStepName,
      status: step.status as TimelineStepStatus,
      startedAt: step.startedAt?.toISOString() ?? null,
      finishedAt: step.finishedAt?.toISOString() ?? null,
      durationMs: step.durationMs,
      detail: step.detail,
    })),
    lines: lines.map((line) => ({
      id: line.id,
      seq: line.seq,
      level: line.level as LogLevel,
      message: line.message,
      step: line.step,
      createdAt: line.createdAt.toISOString(),
    })),
    nextCursor: last ? last.seq : afterSeq || null,
    totalLines,
  };
}

export async function formatDeploymentLogFile(
  deploymentId: string,
  userId: string,
): Promise<{ filename: string; body: string }> {
  const deployment = await assertDeploymentOwner(deploymentId, userId);
  const [steps, lines] = await Promise.all([
    prisma.deploymentTimelineStep.findMany({
      where: { deploymentId },
      orderBy: { sortOrder: 'asc' },
    }),
    prisma.deploymentLogLine.findMany({
      where: { deploymentId },
      orderBy: { seq: 'asc' },
    }),
  ]);

  const header = [
    `Cherri Hosting deployment log`,
    `Deployment: ${deploymentId}`,
    `Version: v${deployment.version}`,
    `Status: ${deployment.status}`,
    '',
    'Timeline',
  ];
  for (const step of steps) {
    const duration =
      step.durationMs == null ? '—' : `${step.durationMs}ms`;
    header.push(
      `- ${step.step}  ${step.status}  ${duration}${step.detail ? `  ${step.detail}` : ''}`,
    );
  }
  header.push('', 'Logs');
  const bodyLines = lines.map((line) => {
    const ts = line.createdAt.toISOString();
    return `${ts}  ${line.level.toUpperCase().padEnd(5, ' ')}  ${line.message}`;
  });
  if (bodyLines.length === 0) {
    bodyLines.push('No log lines were recorded for this deployment.');
  }

  return {
    filename: `cherri-v${deployment.version}-${deploymentId.slice(0, 8)}.log`,
    body: `${header.join('\n')}\n${bodyLines.join('\n')}\n`,
  };
}
