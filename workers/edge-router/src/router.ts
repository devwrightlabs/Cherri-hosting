/**
 * Hostname / slug routing for multi-tenant R2 site serving.
 *
 * Isolation rules:
 *   - Assets live at projects/{projectId}/{deployId}/<path>
 *   - Live traffic reads only projects/{projectId}/active.json
 *   - Path traversal and cross-tenant prefix escapes are rejected
 */

const SAFE_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ActivePointer {
  projectId: string;
  deployId: string;
  slug: string;
  versionNumber?: number;
  updatedAt?: string;
}

export interface RouterEnv {
  BUNDLES: R2Bucket;
  PUBLIC_HOST_SUFFIX?: string;
}

function assertSafeId(value: string, label: string): string {
  if (!SAFE_ID.test(value)) {
    throw new Error(`Unsafe ${label}`);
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

export function objectKey(projectId: string, deployId: string, filePath: string): string {
  return `projects/${assertSafeId(projectId, 'projectId')}/${assertSafeId(deployId, 'deployId')}/${normalizeObjectPath(filePath)}`;
}

async function readJson<T>(bucket: R2Bucket, key: string): Promise<T | null> {
  const obj = await bucket.get(key);
  if (!obj) return null;
  return (await obj.json()) as T;
}

export async function resolveProject(
  request: Request,
  env: RouterEnv,
): Promise<{ projectId: string; assetPath: string } | null> {
  const url = new URL(request.url);
  const hosted = /^\/hosted\/([a-zA-Z0-9_-]+)(?:\/(.*))?$/.exec(url.pathname);
  if (hosted) {
    const slug = hosted[1].toLowerCase();
    const mapped = await readJson<{ projectId?: string }>(env.BUNDLES, `slugs/${slug}.json`);
    return {
      projectId: mapped?.projectId || hosted[1],
      assetPath: hosted[2] || 'index.html',
    };
  }

  const host = url.hostname.toLowerCase();
  const hostMapped = await readJson<{ projectId?: string }>(env.BUNDLES, `hosts/${host}.json`);
  if (hostMapped?.projectId) {
    return {
      projectId: hostMapped.projectId,
      assetPath: url.pathname.replace(/^\/+/, '') || 'index.html',
    };
  }

  const suffix = (env.PUBLIC_HOST_SUFFIX || 'cherri.app').toLowerCase();
  if (host.endsWith(`.${suffix}`)) {
    const slug = host.slice(0, -(suffix.length + 1)).toLowerCase();
    if (SAFE_ID.test(slug)) {
      const mapped = await readJson<{ projectId?: string }>(env.BUNDLES, `slugs/${slug}.json`);
      return {
        projectId: mapped?.projectId || slug,
        assetPath: url.pathname.replace(/^\/+/, '') || 'index.html',
      };
    }
  }

  return null;
}

function assertNoTraversal(rawUrl: string): void {
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    throw new Error('Invalid object path encoding.');
  }
  if (
    rawUrl.includes('..') ||
    decoded.includes('..') ||
    /%2e%2e/i.test(rawUrl) ||
    rawUrl.includes('\\') ||
    decoded.includes('\\')
  ) {
    throw new Error('Path traversal is not allowed.');
  }
}

export async function serveFromR2(request: Request, env: RouterEnv): Promise<Response> {
  try {
    assertNoTraversal(request.url);
    const resolved = await resolveProject(request, env);
    if (!resolved) {
      return new Response(JSON.stringify({ error: 'Unknown host or slug.' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const pointer = await readJson<ActivePointer>(
      env.BUNDLES,
      `projects/${assertSafeId(resolved.projectId, 'projectId')}/active.json`,
    );
    if (!pointer?.deployId) {
      return new Response(JSON.stringify({ error: 'No active deployment for this project.' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const assetPath = normalizeObjectPath(resolved.assetPath);
    let object = await env.BUNDLES.get(objectKey(resolved.projectId, pointer.deployId, assetPath));
    if (!object && !assetPath.includes('.')) {
      object = await env.BUNDLES.get(objectKey(resolved.projectId, pointer.deployId, 'index.html'));
    }
    if (!object) {
      const notFound = await env.BUNDLES.get(
        objectKey(resolved.projectId, pointer.deployId, '404.html'),
      );
      if (notFound) {
        const headers = new Headers();
        notFound.writeHttpMetadata(headers);
        headers.set('content-type', headers.get('content-type') || 'text/html');
        return new Response(notFound.body, { status: 404, headers });
      }
      return new Response(JSON.stringify({ error: 'Asset not found.' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }

    const headers = new Headers();
    object.writeHttpMetadata(headers);
    if (!headers.get('content-type')) {
      headers.set('content-type', guessMime(assetPath));
    }
    headers.set('etag', object.httpEtag);
    headers.set('cache-control', 'public, max-age=60');
    return new Response(object.body, { status: 200, headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Bad request';
    const status = /traversal|unsafe|invalid/i.test(message) ? 400 : 500;
    return new Response(JSON.stringify({ error: message }), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }
}

function guessMime(filePath: string): string {
  const ext = filePath.includes('.') ? filePath.split('.').pop()?.toLowerCase() : '';
  const types: Record<string, string> = {
    html: 'text/html; charset=utf-8',
    htm: 'text/html; charset=utf-8',
    css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8',
    json: 'application/json; charset=utf-8',
    txt: 'text/plain; charset=utf-8',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    ico: 'image/x-icon',
    woff2: 'font/woff2',
  };
  return (ext && types[ext]) || 'application/octet-stream';
}
