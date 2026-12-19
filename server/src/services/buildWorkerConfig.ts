/**
 * Configuration for the isolated build worker.
 *
 * The API and the worker share BUILD_WORKER_SECRET (an HMAC key). The worker
 * must not receive Cherri's runtime secrets. Production refuses to build
 * inside the API process unless ALLOW_INPROCESS_BUILDS=true, which is a
 * local-dev break-glass and is not safe for a public launch.
 */

import { isStrongWorkerSecret } from './buildWorkerAuth';

export interface RemoteBuilderDescription {
  available: boolean;
  reason: string;
  /** Hostname (and port) only. Never the secret, never userinfo. */
  host?: string;
}

export type BuildExecutionPlan =
  | { mode: 'remote'; baseUrl: string; secret: string; host: string }
  | { mode: 'local'; reason: string }
  | { mode: 'refused'; reason: string };

/** Compressed request body and uncompressed source cap. Override on both services together. */
export const DEFAULT_MAX_SOURCE_BYTES = 512 * 1024 * 1024;

/**
 * Names and prefixes that mean "this environment is the Cherri API, not a
 * build sandbox". The worker process exits if any of these are non-empty.
 * Railway's own RAILWAY_* metadata is intentionally not in this list — every
 * Railway service receives it, and it is not a Cherri credential.
 */
const FORBIDDEN_WORKER_ENV_EXACT = new Set([
  'DATABASE_URL',
  'DIRECT_URL',
  'JWT_SECRET',
  'PI_PROXY_ENCRYPTION_KEY',
  'ENV_ENCRYPTION_KEY',
  'CHERRI_PROVIDER_API_KEY',
  'PINET_NATIVE_DNS_API_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'RAILWAY_API_TOKEN',
  'CLOUDFLARE_API_TOKEN',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'SNAPSHOT_ENCRYPTION_KEY',
  'SNAPSHOT_S3_ACCESS_KEY_ID',
  'SNAPSHOT_S3_SECRET_ACCESS_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'POSTGRES_PASSWORD',
  'PGPASSWORD',
  'NPM_TOKEN',
  'NODE_AUTH_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
]);

const FORBIDDEN_WORKER_ENV_PREFIXES = ['PI_API_KEY', 'PINATA_'];

export function maxSourceBytes(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.BUILD_WORKER_MAX_SOURCE_BYTES?.trim();
  if (!raw) return DEFAULT_MAX_SOURCE_BYTES;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_SOURCE_BYTES;
  return Math.floor(n);
}

/** Forbidden variable NAMES present with a non-empty value. Values are never returned. */
export function findForbiddenWorkerEnv(env: NodeJS.ProcessEnv): string[] {
  const found = new Set<string>();
  for (const [key, value] of Object.entries(env)) {
    if (typeof value !== 'string' || value.trim() === '') continue;
    if (
      FORBIDDEN_WORKER_ENV_EXACT.has(key) ||
      FORBIDDEN_WORKER_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      found.add(key);
    }
  }
  return [...found].sort();
}

export function parseWorkerUrl(raw: string | undefined | null): URL | null {
  const text = raw?.trim() ?? '';
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.search || url.hash) return null;
  // The worker serves /v1/jobs at the origin root. A path prefix would be
  // signed by the client and missed by the server.
  if (url.pathname !== '/' && url.pathname !== '') return null;
  return url;
}

export function workerBaseUrl(url: URL): string {
  const path = url.pathname === '/' ? '' : url.pathname.replace(/\/$/, '');
  return `${url.origin}${path}`;
}

/**
 * Whether the API can dispatch builds to a separate worker.
 * Available only when both the URL and a strong shared secret are set.
 */
export function describeRemoteBuilder(
  env: NodeJS.ProcessEnv = process.env,
): RemoteBuilderDescription {
  const urlRaw = env.BUILD_WORKER_URL?.trim() ?? '';
  const secret = env.BUILD_WORKER_SECRET;
  if (!urlRaw && !secret?.trim()) {
    return {
      available: false,
      reason:
        'BUILD_WORKER_URL and BUILD_WORKER_SECRET are not set, so there is no isolated build worker.',
    };
  }
  const url = parseWorkerUrl(urlRaw);
  if (!url) {
    return {
      available: false,
      reason:
        'BUILD_WORKER_URL must be an http(s) URL with no username, password, query, or hash.',
    };
  }
  if (!isStrongWorkerSecret(secret)) {
    return {
      available: false,
      reason:
        'BUILD_WORKER_SECRET must be 64 hex characters (generate with: openssl rand -hex 32) and must match the build worker.',
    };
  }
  return {
    available: true,
    host: url.host,
    reason:
      'Isolated build worker is configured. Untrusted builds are dispatched over HMAC-signed HTTP and do not run in the API process.',
  };
}

/**
 * Where the next build is allowed to run.
 * Remote wins whenever it is configured. A remote failure must not fall back
 * to the API process — callers fail the job instead.
 */
export function resolveBuildExecution(env: NodeJS.ProcessEnv = process.env): BuildExecutionPlan {
  const described = describeRemoteBuilder(env);
  if (described.available && described.host) {
    const url = parseWorkerUrl(env.BUILD_WORKER_URL);
    if (!url) {
      return { mode: 'refused', reason: described.reason };
    }
    return {
      mode: 'remote',
      baseUrl: workerBaseUrl(url),
      secret: env.BUILD_WORKER_SECRET!.trim(),
      host: described.host,
    };
  }

  const production = (env.NODE_ENV ?? '').trim() === 'production';
  const allowInProcess = (env.ALLOW_INPROCESS_BUILDS ?? '').trim() === 'true';
  if (production && !allowInProcess) {
    return {
      mode: 'refused',
      reason:
        `${described.reason} Production will not run untrusted builds inside the API server. ` +
        'Configure the isolated build worker (BUILD_WORKER_URL and BUILD_WORKER_SECRET), ' +
        'or set ALLOW_INPROCESS_BUILDS=true only on a local development machine.',
    };
  }
  if (production && allowInProcess) {
    return {
      mode: 'local',
      reason:
        'ALLOW_INPROCESS_BUILDS=true is set, so this production process will run untrusted builds in-process. ' +
        'That shares the API host with user code and is not safe for a public launch.',
    };
  }
  return {
    mode: 'local',
    reason: `${described.reason} In-process hardened builds are allowed because NODE_ENV is not production.`,
  };
}

function parsePosixId(raw: string | undefined): number | null {
  const text = raw?.trim() ?? '';
  if (!/^[1-9]\d*$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isInteger(n) || n <= 0 || n > 65535) return null;
  return n;
}

/**
 * Identity build steps should drop to when the worker itself is root.
 * Returns null when the process is not root (nothing to drop) or when the
 * uid is unset. The boot check refuses the root+unset combination.
 */
export function resolveBuildDrop(
  env: NodeJS.ProcessEnv,
  euid: number | undefined,
): { uid: number; gid: number } | null {
  if (euid !== 0) return null;
  const uid = parsePosixId(env.BUILD_WORKER_RUN_UID);
  if (uid === null) return null;
  const gid = parsePosixId(env.BUILD_WORKER_RUN_GID) ?? uid;
  return { uid, gid };
}

export function currentEuid(): number | undefined {
  return typeof process.getuid === 'function' ? process.getuid() : undefined;
}

/**
 * Fail closed before the worker accepts any job. Throws a message that names
 * forbidden variables but never their values.
 */
export function assertWorkerBootSafe(
  env: NodeJS.ProcessEnv = process.env,
  euid: number | undefined = currentEuid(),
): void {
  const forbidden = findForbiddenWorkerEnv(env);
  if (forbidden.length > 0) {
    throw new Error(
      `Build worker refuses to start: forbidden secret env present (${forbidden.join(', ')}). ` +
        'This process must not have Cherri API credentials, database URLs, or provider tokens.',
    );
  }
  if (!isStrongWorkerSecret(env.BUILD_WORKER_SECRET)) {
    throw new Error(
      'Build worker refuses to start: BUILD_WORKER_SECRET must be 64 hex characters (openssl rand -hex 32).',
    );
  }
  if (euid === 0 && !resolveBuildDrop(env, 0)) {
    throw new Error(
      'Build worker refuses to start as root without BUILD_WORKER_RUN_UID. ' +
        'Build steps would run as root and could read this process environment.',
    );
  }
}
