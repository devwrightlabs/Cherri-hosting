/**
 * Per-project environment variables and secrets.
 *
 * Ownership is enforced by every public function: a project that is not owned
 * by `userId` is treated as missing (404), never as a 403 that would confirm
 * the id exists. List responses mask secret values. Reveal is the only path
 * that returns a secret, and each reveal is audited without the value.
 */
import { prisma } from '../utils/prismaClient';
import { logger } from '../utils/logger';
import { decryptSecret, encryptSecret, EnvEncryptionConfigError } from './envCrypto';

export const ENV_SCOPES = ['production', 'preview', 'all'] as const;
export type EnvScope = (typeof ENV_SCOPES)[number];

export const ENV_KEY_PATTERN = /^[A-Z_][A-Z0-9_]{0,127}$/;
export const SECRET_MASK = '••••••••';
const MAX_VALUE_LENGTH = 8192;
const MAX_VARS_PER_PROJECT = 100;

export class ProjectEnvError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ProjectEnvError';
    this.status = status;
  }
}

export interface EnvVarPublic {
  id: string;
  key: string;
  value: string;
  isSecret: boolean;
  scope: EnvScope;
  createdAt: string;
  updatedAt: string;
}

export function isEnvScope(value: unknown): value is EnvScope {
  return typeof value === 'string' && (ENV_SCOPES as readonly string[]).includes(value);
}

export function validateEnvKey(key: unknown): string {
  if (typeof key !== 'string' || !ENV_KEY_PATTERN.test(key)) {
    throw new ProjectEnvError(
      400,
      'Key must start with A–Z or underscore and contain only A–Z, 0–9, and underscore (max 128 characters).',
    );
  }
  return key;
}

export function validateEnvValue(value: unknown): string {
  if (typeof value !== 'string') {
    throw new ProjectEnvError(400, 'Value must be a string.');
  }
  if (value.length > MAX_VALUE_LENGTH) {
    throw new ProjectEnvError(400, `Value must be at most ${MAX_VALUE_LENGTH} characters.`);
  }
  return value;
}

async function requireOwnedProject(projectId: string, userId: string) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId, lifecycleStatus: { not: 'DELETED' } },
    select: { id: true },
  });
  if (!project) {
    throw new ProjectEnvError(404, 'Project not found');
  }
  return project;
}

function toPublic(row: {
  id: string;
  key: string;
  encryptedValue: string;
  iv: string;
  authTag: string;
  isSecret: boolean;
  scope: string;
  createdAt: Date;
  updatedAt: Date;
}): EnvVarPublic {
  let value = SECRET_MASK;
  if (!row.isSecret) {
    value = decryptSecret({
      encryptedValue: row.encryptedValue,
      iv: row.iv,
      authTag: row.authTag,
    });
  }
  return {
    id: row.id,
    key: row.key,
    value,
    isSecret: row.isSecret,
    scope: isEnvScope(row.scope) ? row.scope : 'all',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listProjectEnvVars(projectId: string, userId: string): Promise<EnvVarPublic[]> {
  await requireOwnedProject(projectId, userId);
  const rows = await prisma.projectEnvVar.findMany({
    where: { projectId },
    orderBy: [{ key: 'asc' }, { scope: 'asc' }],
  });
  return rows.map(toPublic);
}

export async function upsertProjectEnvVar(
  projectId: string,
  userId: string,
  input: { key: unknown; value: unknown; isSecret?: unknown; scope?: unknown },
): Promise<EnvVarPublic> {
  await requireOwnedProject(projectId, userId);
  const key = validateEnvKey(input.key);
  const value = validateEnvValue(input.value);
  const isSecret = input.isSecret === undefined ? true : Boolean(input.isSecret);
  const scope: EnvScope = input.scope === undefined ? 'all' : (input.scope as EnvScope);
  if (!isEnvScope(scope)) {
    throw new ProjectEnvError(400, 'Scope must be production, preview, or all.');
  }

  const encrypted = encryptSecret(value);

  const existing = await prisma.projectEnvVar.findUnique({
    where: { projectId_key_scope: { projectId, key, scope } },
  });

  if (!existing) {
    const count = await prisma.projectEnvVar.count({ where: { projectId } });
    if (count >= MAX_VARS_PER_PROJECT) {
      throw new ProjectEnvError(400, `A project can store at most ${MAX_VARS_PER_PROJECT} variables.`);
    }
  }

  const row = existing
    ? await prisma.projectEnvVar.update({
        where: { id: existing.id },
        data: {
          encryptedValue: encrypted.encryptedValue,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          isSecret,
        },
      })
    : await prisma.projectEnvVar.create({
        data: {
          projectId,
          key,
          encryptedValue: encrypted.encryptedValue,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          isSecret,
          scope,
        },
      });

  logger.info('Project env var saved', { projectId, key, scope, isSecret, updated: Boolean(existing) });
  return toPublic(row);
}

export async function revealProjectEnvVar(
  projectId: string,
  userId: string,
  varId: string,
): Promise<{ id: string; key: string; value: string; isSecret: boolean; scope: EnvScope }> {
  await requireOwnedProject(projectId, userId);
  const row = await prisma.projectEnvVar.findFirst({
    where: { id: varId, projectId },
  });
  if (!row) {
    throw new ProjectEnvError(404, 'Variable not found');
  }

  const value = decryptSecret({
    encryptedValue: row.encryptedValue,
    iv: row.iv,
    authTag: row.authTag,
  });

  await prisma.projectEnvVarReveal.create({
    data: { projectId, envVarId: row.id, userId },
  });

  logger.info('Project env var revealed', { projectId, varId: row.id, key: row.key, userId });

  return {
    id: row.id,
    key: row.key,
    value,
    isSecret: row.isSecret,
    scope: isEnvScope(row.scope) ? row.scope : 'all',
  };
}

export async function deleteProjectEnvVar(
  projectId: string,
  userId: string,
  varId: string,
): Promise<void> {
  await requireOwnedProject(projectId, userId);
  const row = await prisma.projectEnvVar.findFirst({
    where: { id: varId, projectId },
    select: { id: true, key: true },
  });
  if (!row) {
    throw new ProjectEnvError(404, 'Variable not found');
  }
  await prisma.projectEnvVar.delete({ where: { id: row.id } });
  logger.info('Project env var deleted', { projectId, varId: row.id, key: row.key });
}

export { EnvEncryptionConfigError };
