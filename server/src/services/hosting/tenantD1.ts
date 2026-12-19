/**
 * Per-tenant D1 isolation for paid full-stack projects.
 *
 * Each project gets its own D1 database name/id. Databases are never shared
 * across tenants. When Cloudflare credentials are missing, provisioning is
 * stubbed locally and recorded as STUBBED — never faked as a live database.
 */
import axios from 'axios';
import { prisma } from '../../utils/prismaClient';
import { assertSafeId } from './r2Keys';

export interface TenantD1Record {
  projectId: string;
  databaseName: string;
  databaseId: string | null;
  status: 'STUBBED' | 'PROVISIONED';
}

const memory = new Map<string, TenantD1Record>();

export function tenantDatabaseName(projectId: string): string {
  return `cherri-tenant-${assertSafeId(projectId, 'projectId')}`;
}

export function isLiveD1Configured(): boolean {
  return Boolean(
    process.env.CLOUDFLARE_ACCOUNT_ID?.trim() &&
      process.env.CLOUDFLARE_API_TOKEN?.trim(),
  );
}

async function persist(record: TenantD1Record): Promise<void> {
  memory.set(record.projectId, record);
  if (!process.env.DATABASE_URL) return;
  try {
    await prisma.tenantDatabase.upsert({
      where: { projectId: record.projectId },
      create: {
        projectId: record.projectId,
        databaseName: record.databaseName,
        databaseId: record.databaseId,
        status: record.status,
      },
      update: {
        databaseName: record.databaseName,
        databaseId: record.databaseId,
        status: record.status,
      },
    });
  } catch {
    // Tests without a migrated TenantDatabase table still keep in-memory isolation.
  }
}

export async function provisionTenantD1(projectId: string): Promise<TenantD1Record> {
  const existing = memory.get(projectId) ?? (await loadPersisted(projectId));
  if (existing) return existing;

  const databaseName = tenantDatabaseName(projectId);
  for (const row of memory.values()) {
    if (row.databaseName === databaseName && row.projectId !== projectId) {
      throw new Error('Refusing to share a D1 database across tenants.');
    }
  }

  if (!isLiveD1Configured()) {
    const stub: TenantD1Record = {
      projectId,
      databaseName,
      databaseId: null,
      status: 'STUBBED',
    };
    await persist(stub);
    return stub;
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID!.trim();
  const token = process.env.CLOUDFLARE_API_TOKEN!.trim();
  const res = await axios.post<{ result: { uuid: string; name: string } }>(
    `https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`,
    { name: databaseName },
    { headers: { Authorization: `Bearer ${token}` } },
  );

  const record: TenantD1Record = {
    projectId,
    databaseName,
    databaseId: res.data.result.uuid,
    status: 'PROVISIONED',
  };
  await persist(record);
  return record;
}

async function loadPersisted(projectId: string): Promise<TenantD1Record | null> {
  if (!process.env.DATABASE_URL) return null;
  try {
    const row = await prisma.tenantDatabase.findUnique({ where: { projectId } });
    if (!row) return null;
    const record: TenantD1Record = {
      projectId: row.projectId,
      databaseName: row.databaseName,
      databaseId: row.databaseId,
      status: row.status === 'PROVISIONED' ? 'PROVISIONED' : 'STUBBED',
    };
    memory.set(projectId, record);
    return record;
  } catch {
    return null;
  }
}

export function getTenantD1(projectId: string): TenantD1Record | undefined {
  return memory.get(projectId);
}

export function listTenantD1(): TenantD1Record[] {
  return [...memory.values()];
}

export function __resetTenantD1Memory(): void {
  memory.clear();
}
