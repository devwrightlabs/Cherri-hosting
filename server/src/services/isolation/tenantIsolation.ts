/**
 * Per-tenant isolation allocator.
 *
 * Assigns deterministic D1 / R2 / Worker isolation keys from a project id and
 * refuses any path that could escape that tenant: `..`, null bytes, encoded
 * traversal, absolute paths, or a prefix that belongs to another project.
 *
 * Keys are derived, never random, so the same project always maps to the same
 * namespace. Prefixes always end with `/` so `tenants/<id>/` cannot collide
 * with `tenants/<id>-other/`.
 */

import crypto from 'node:crypto';

export class IsolationViolationError extends Error {
  readonly code = 'ISOLATION_VIOLATION' as const;
  constructor(message: string) {
    super(message);
    this.name = 'IsolationViolationError';
  }
}

export interface TenantIsolationKeys {
  projectId: string;
  d1Namespace: string;
  r2Prefix: string;
  workerIsolationKey: string;
}

const PROJECT_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Compact, filesystem-safe token derived from the project id. */
function projectToken(projectId: string): string {
  assertProjectId(projectId);
  return projectId.replace(/-/g, '').toLowerCase();
}

export function assertProjectId(projectId: string): void {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) {
    throw new IsolationViolationError('Project id is not a valid tenant identifier.');
  }
}

/**
 * Deterministic isolation keys for a project. Same input always yields the
 * same keys; two different project ids never share a namespace or prefix.
 */
export function allocateTenantIsolation(projectId: string): TenantIsolationKeys {
  const token = projectToken(projectId);
  // Short hash suffix makes accidental prefix overlap obvious in logs without
  // changing the 1:1 mapping from project id → keys.
  const digest = crypto.createHash('sha256').update(`cherri-tenant:${projectId}`).digest('hex').slice(0, 8);
  return {
    projectId,
    d1Namespace: `cherri_d1_${token}`,
    r2Prefix: `tenants/${token}_${digest}/`,
    workerIsolationKey: `cherri_wk_${token}`,
  };
}

export function prefixesCollide(a: string, b: string): boolean {
  if (a === b) return true;
  return a.startsWith(b) || b.startsWith(a);
}

function decodePath(raw: string): string {
  let current = raw;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      throw new IsolationViolationError('Object path is not valid encoding.');
    }
  }
  return current;
}

/**
 * Normalize a tenant-relative object path. Rejects traversal, null bytes,
 * absolute paths, and empty segments that would escape the prefix.
 */
export function sanitizeTenantRelativePath(relativePath: string): string {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    throw new IsolationViolationError('Object path is required.');
  }
  if (relativePath.includes('\0') || relativePath.includes('%00')) {
    throw new IsolationViolationError('Object path contains a null byte.');
  }

  const decoded = decodePath(relativePath).replace(/\\/g, '/');
  if (decoded.includes('\0')) {
    throw new IsolationViolationError('Object path contains a null byte.');
  }
  if (decoded.startsWith('/') || /^[a-zA-Z]:\//.test(decoded)) {
    throw new IsolationViolationError('Absolute object paths are not allowed.');
  }

  const parts: string[] = [];
  for (const segment of decoded.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..' || segment === '%2e%2e' || segment === '%2E%2E') {
      throw new IsolationViolationError('Path traversal is not allowed.');
    }
    if (segment.includes('\0')) {
      throw new IsolationViolationError('Object path contains a null byte.');
    }
    parts.push(segment);
  }
  if (parts.length === 0) {
    throw new IsolationViolationError('Object path is empty after normalization.');
  }
  return parts.join('/');
}

/** Resolve a relative path into this project's R2 prefix. */
export function resolveR2ObjectKey(projectId: string, relativePath: string): string {
  const keys = allocateTenantIsolation(projectId);
  const safe = sanitizeTenantRelativePath(relativePath);
  const resolved = `${keys.r2Prefix}${safe}`;
  assertR2KeyOwnedByProject(projectId, resolved);
  return resolved;
}

/**
 * Confirm an R2 key sits strictly inside this project's prefix.
 * A key for another tenant, a sibling prefix, or a traversal leftover is refused.
 */
export function assertR2KeyOwnedByProject(projectId: string, objectKey: string): void {
  const keys = allocateTenantIsolation(projectId);
  if (typeof objectKey !== 'string' || objectKey.length === 0) {
    throw new IsolationViolationError('Object key is required.');
  }
  if (objectKey.includes('\0') || objectKey.includes('%00')) {
    throw new IsolationViolationError('Object key contains a null byte.');
  }
  const decoded = decodePath(objectKey).replace(/\\/g, '/');
  if (decoded.split('/').some((segment) => segment === '..')) {
    throw new IsolationViolationError('Path traversal is not allowed.');
  }
  if (!decoded.startsWith(keys.r2Prefix)) {
    throw new IsolationViolationError('Object key is outside this project namespace.');
  }
  const rest = decoded.slice(keys.r2Prefix.length);
  if (rest.length === 0 || rest.startsWith('/') || rest.includes('//')) {
    throw new IsolationViolationError('Object key is outside this project namespace.');
  }
}

export function assertD1NamespaceOwnedByProject(projectId: string, namespace: string): void {
  const keys = allocateTenantIsolation(projectId);
  if (namespace !== keys.d1Namespace) {
    throw new IsolationViolationError('D1 namespace does not belong to this project.');
  }
}

export function assertWorkerKeyOwnedByProject(projectId: string, workerKey: string): void {
  const keys = allocateTenantIsolation(projectId);
  if (workerKey !== keys.workerIsolationKey) {
    throw new IsolationViolationError('Worker isolation key does not belong to this project.');
  }
}

/**
 * Cross-project access check: the requested resource must be owned by the
 * calling project. Used before any D1/R2/Worker operation.
 */
export function assertSameTenant(opts: {
  callerProjectId: string;
  resourceProjectId: string;
  r2Key?: string;
  d1Namespace?: string;
  workerIsolationKey?: string;
}): void {
  if (opts.callerProjectId !== opts.resourceProjectId) {
    throw new IsolationViolationError('Cross-project resource access is not allowed.');
  }
  if (opts.r2Key) assertR2KeyOwnedByProject(opts.callerProjectId, opts.r2Key);
  if (opts.d1Namespace) assertD1NamespaceOwnedByProject(opts.callerProjectId, opts.d1Namespace);
  if (opts.workerIsolationKey) {
    assertWorkerKeyOwnedByProject(opts.callerProjectId, opts.workerIsolationKey);
  }
}
