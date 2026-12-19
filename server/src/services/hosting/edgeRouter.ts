import { getMimeType } from '../../utils/deployFiles';
import {
  createObjectStore,
  readActivePointer,
  readProjectIdForHost,
  readProjectIdForSlug,
  type ObjectStore,
} from './r2ObjectStore';
import { normalizeObjectPath, objectKey } from './r2Keys';
import { CHERRI_CSP } from '../../middleware/securityHeaders';

export interface EdgeRequest {
  hostname: string;
  pathname: string;
}

export interface EdgeResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

function securityHeaders(contentType: string): Record<string, string> {
  return {
    'content-type': contentType,
    'content-security-policy': CHERRI_CSP,
    'cache-control': 'public, max-age=60',
  };
}

export function resolveSlug(req: EdgeRequest): { slug: string; assetPath: string } | null {
  const hosted = /^\/hosted\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/.exec(req.pathname);
  if (hosted) {
    return { slug: hosted[1], assetPath: hosted[2] || 'index.html' };
  }
  const host = (req.hostname.split(':')[0] ?? '').toLowerCase();
  const sub = host.split('.')[0] ?? '';
  if (sub && sub !== 'www' && sub !== 'localhost' && !/^\d+$/.test(sub) && host.includes('.')) {
    return { slug: sub, assetPath: req.pathname.replace(/^\/+/, '') || 'index.html' };
  }
  return null;
}

function assertNoTraversal(raw: string): void {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    throw new Error('Invalid object path encoding.');
  }
  if (
    raw.includes('..') ||
    decoded.includes('..') ||
    /%2e%2e/i.test(raw) ||
    raw.includes('\\') ||
    decoded.includes('\\')
  ) {
    throw new Error('Path traversal is not allowed.');
  }
}

export async function serveEdgeRequest(
  req: EdgeRequest,
  store: ObjectStore = createObjectStore(),
): Promise<EdgeResponse> {
  try {
    assertNoTraversal(req.pathname);
    const host = (req.hostname.split(':')[0] ?? '').toLowerCase();
    const hosted = resolveSlug(req);
    let projectId: string | null = null;
    let assetPath = req.pathname.replace(/^\/+/, '') || 'index.html';

    if (hosted && req.pathname.startsWith('/hosted/')) {
      projectId = (await readProjectIdForSlug(store, hosted.slug)) ?? hosted.slug;
      assetPath = hosted.assetPath;
    } else if (host) {
      projectId = await readProjectIdForHost(store, host);
      if (!projectId && hosted) {
        projectId = (await readProjectIdForSlug(store, hosted.slug)) ?? hosted.slug;
        assetPath = hosted.assetPath;
      }
    }

    if (!projectId) {
      return {
        status: 404,
        headers: securityHeaders('application/json'),
        body: Buffer.from(JSON.stringify({ error: 'Unknown host or slug.' })),
      };
    }

    const pointer = await readActivePointer(store, projectId);
    if (!pointer) {
      return {
        status: 404,
        headers: securityHeaders('application/json'),
        body: Buffer.from(JSON.stringify({ error: 'No active deployment for this project.' })),
      };
    }

    const normalized = normalizeObjectPath(assetPath);
    let obj = await store.get(objectKey(projectId, pointer.deployId, normalized));
    if (!obj && !normalized.includes('.')) {
      obj = await store.get(objectKey(projectId, pointer.deployId, 'index.html'));
    }
    if (!obj) {
      const fallback = await store.get(objectKey(projectId, pointer.deployId, '404.html'));
      if (fallback) {
        return {
          status: 404,
          headers: securityHeaders(fallback.contentType || 'text/html'),
          body: fallback.body,
        };
      }
      return {
        status: 404,
        headers: securityHeaders('application/json'),
        body: Buffer.from(JSON.stringify({ error: 'Asset not found.' })),
      };
    }

    return {
      status: 200,
      headers: securityHeaders(obj.contentType || getMimeType(normalized)),
      body: obj.body,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bad request';
    const status = /traversal|unsafe|invalid/i.test(message) ? 400 : 500;
    return {
      status,
      headers: securityHeaders('application/json'),
      body: Buffer.from(JSON.stringify({ error: message })),
    };
  }
}
