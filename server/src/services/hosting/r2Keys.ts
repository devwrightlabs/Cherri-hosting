/**
 * Multi-tenant R2 key helpers.
 *
 * Every deploy is stored under an immutable prefix:
 *   projects/{projectId}/{deployId}/<path>
 * The live site is selected only by that project's active pointer:
 *   projects/{projectId}/active.json
 */

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_HOST = /^[a-z0-9.-]{1,253}$/;

export function assertSafeId(value: string, label: string): string {
  if (!SAFE_ID.test(value)) {
    throw new Error(`Unsafe ${label}: refusing cross-tenant or traversal id.`);
  }
  return value;
}

export function normalizeObjectPath(requestPath: string): string {
  const raw = requestPath.replace(/^\/+/, '');
  if (!raw) return 'index.html';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new Error('Invalid object path encoding.');
  }
  const parts = decoded.split('/').filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..' || part.includes('\\'))) {
    throw new Error('Path traversal is not allowed.');
  }
  if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0')) {
    throw new Error('Path traversal is not allowed.');
  }
  return parts.join('/');
}

export function deployPrefix(projectId: string, deployId: string): string {
  return `projects/${assertSafeId(projectId, 'projectId')}/${assertSafeId(deployId, 'deployId')}`;
}

export function objectKey(projectId: string, deployId: string, filePath: string): string {
  return `${deployPrefix(projectId, deployId)}/${normalizeObjectPath(filePath)}`;
}

export function activePointerKey(projectId: string): string {
  return `projects/${assertSafeId(projectId, 'projectId')}/active.json`;
}

export function slugIndexKey(slug: string): string {
  return `slugs/${assertSafeId(slug, 'slug').toLowerCase()}.json`;
}

export function hostIndexKey(hostname: string): string {
  const host = hostname.trim().toLowerCase();
  if (!SAFE_HOST.test(host) || host.includes('..')) {
    throw new Error('Unsafe hostname.');
  }
  return `hosts/${host}.json`;
}

export interface ActivePointer {
  projectId: string;
  deployId: string;
  slug: string;
  versionNumber: number;
  updatedAt: string;
}
