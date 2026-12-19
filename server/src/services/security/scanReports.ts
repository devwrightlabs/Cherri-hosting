import { prisma } from '../../utils/prismaClient';
import type { DeployFile } from '../../utils/deployFiles';
import {
  scanPreDeployBundle,
  type PreDeployScanResult,
  type ScanStatus,
} from './preDeployScanner';
import { allocateTenantIsolation } from '../isolation/tenantIsolation';
import { logger } from '../../utils/logger';

export type ScanTrigger = 'UPLOAD' | 'DEPLOY' | 'MANUAL';

export interface PersistedScanReport {
  id: string;
  projectId: string;
  deploymentId: string | null;
  status: ScanStatus;
  findings: PreDeployScanResult['findings'];
  filesScanned: number;
  trigger: string;
  createdAt: string;
}

function parseFindings(raw: string): PreDeployScanResult['findings'] {
  try {
    const parsed = JSON.parse(raw) as PreDeployScanResult['findings'];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function serializeScanReport(row: {
  id: string;
  projectId: string;
  deploymentId: string | null;
  status: string;
  findings: string;
  filesScanned: number;
  trigger: string;
  createdAt: Date;
}): PersistedScanReport {
  return {
    id: row.id,
    projectId: row.projectId,
    deploymentId: row.deploymentId,
    status: row.status as ScanStatus,
    findings: parseFindings(row.findings),
    filesScanned: row.filesScanned,
    trigger: row.trigger,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function persistScanReport(opts: {
  projectId: string;
  deploymentId?: string | null;
  trigger: ScanTrigger;
  result: PreDeployScanResult;
}): Promise<PersistedScanReport> {
  const row = await prisma.preDeployScanReport.create({
    data: {
      projectId: opts.projectId,
      deploymentId: opts.deploymentId ?? null,
      status: opts.result.status,
      findings: JSON.stringify(opts.result.findings),
      filesScanned: opts.result.filesScanned,
      trigger: opts.trigger,
    },
  });
  return serializeScanReport(row);
}

export async function scanAndPersist(opts: {
  projectId: string;
  files: DeployFile[];
  trigger: ScanTrigger;
  deploymentId?: string | null;
}): Promise<{ result: PreDeployScanResult; report: PersistedScanReport }> {
  const result = scanPreDeployBundle(opts.files);
  const report = await persistScanReport({
    projectId: opts.projectId,
    deploymentId: opts.deploymentId,
    trigger: opts.trigger,
    result,
  });
  if (result.status !== 'PASS') {
    logger.warn('Pre-deploy scan flagged a bundle', {
      projectId: opts.projectId,
      status: result.status,
      findingCount: result.findings.length,
      trigger: opts.trigger,
    });
  }
  return { result, report };
}

export async function listScanReports(projectId: string, take = 20): Promise<PersistedScanReport[]> {
  const rows = await prisma.preDeployScanReport.findMany({
    where: { projectId },
    orderBy: { createdAt: 'desc' },
    take,
  });
  return rows.map(serializeScanReport);
}

/** Persist isolation keys on the project row if they are missing. */
export async function ensureProjectIsolation(projectId: string): Promise<{
  d1Namespace: string;
  r2Prefix: string;
  workerIsolationKey: string;
}> {
  const keys = allocateTenantIsolation(projectId);
  const existing = await prisma.project.findUnique({
    where: { id: projectId },
    select: { d1Namespace: true, r2Prefix: true, workerIsolationKey: true },
  });
  if (
    existing?.d1Namespace === keys.d1Namespace &&
    existing?.r2Prefix === keys.r2Prefix &&
    existing?.workerIsolationKey === keys.workerIsolationKey
  ) {
    return keys;
  }
  await prisma.project.update({
    where: { id: projectId },
    data: {
      d1Namespace: keys.d1Namespace,
      r2Prefix: keys.r2Prefix,
      workerIsolationKey: keys.workerIsolationKey,
    },
  });
  return keys;
}

export function filesFromSingle(single: { buffer: Buffer; name: string; mimeType: string } | null): DeployFile[] {
  if (!single) return [];
  return [{ buffer: single.buffer, path: single.name, mimeType: single.mimeType }];
}
