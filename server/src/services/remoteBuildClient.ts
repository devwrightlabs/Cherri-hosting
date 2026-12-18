/**
 * Client for the isolated build worker.
 *
 * The app sends source files and polls status, logs, and the built artifact.
 * Transport failures, auth failures, and timeouts are returned as build
 * failures. This module never falls back to running the build locally.
 */

import crypto from 'crypto';
import AdmZip from 'adm-zip';
import { DeployFile, getMimeType, shouldIgnoreFile } from '../utils/deployFiles';
import { buildAuthHeaders } from '../worker/auth';
import type { WorkerBuildFile, WorkerBuildSnapshot, WorkerBuildSubmit, WorkerLogPage } from '../worker/protocol';
import { WORKER_BUILD_ID_RE } from '../worker/protocol';
import { MAX_OUTPUT_BYTES, MAX_OUTPUT_FILES } from './buildExecutor';
import type { BuildSecurityDisclosure } from './buildSecurity';
import type { BuildStatus, PackageManager } from './buildTypes';

export class RemoteBuildError extends Error {
  readonly kind: 'auth' | 'timeout' | 'unreachable' | 'rejected' | 'protocol';

  constructor(kind: RemoteBuildError['kind'], message: string) {
    super(message);
    this.name = 'RemoteBuildError';
    this.kind = kind;
  }
}

export interface RemoteBuildClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  requestTimeoutMs?: number;
}

export interface RemoteBuildClient {
  submit(body: WorkerBuildSubmit): Promise<{ id: string }>;
  getStatus(id: string): Promise<WorkerBuildSnapshot>;
  getLogs(id: string, offset: number): Promise<WorkerLogPage>;
  getArtifact(id: string): Promise<DeployFile[]>;
  cancel(id: string): Promise<void>;
}

const NOT_ON_APP_SERVER = 'The build was not run on the app server.';

function joinUrl(baseUrl: string, pathAndQuery: string): string {
  return `${baseUrl.replace(/\/$/, '')}${pathAndQuery}`;
}

/** Path + query the worker will see in `req.originalUrl`. */
export function signaturePath(baseUrl: string, pathAndQuery: string): string {
  const url = new URL(joinUrl(baseUrl, pathAndQuery));
  return `${url.pathname}${url.search}`;
}

function isTimeoutError(err: unknown): boolean {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  return name === 'TimeoutError' || name === 'AbortError';
}

function safeServerError(parsed: unknown, fallback: string): string {
  if (!parsed || typeof parsed !== 'object') return fallback;
  const error = (parsed as { error?: unknown }).error;
  if (typeof error !== 'string') return fallback;
  const trimmed = error.trim();
  if (!trimmed || trimmed.length > 300 || /[\r\n]/.test(trimmed)) return fallback;
  return trimmed;
}

async function readJson(buffer: Buffer): Promise<unknown> {
  try {
    return JSON.parse(buffer.toString('utf8'));
  } catch {
    return null;
  }
}

export function createRemoteBuildClient(opts: RemoteBuildClientOptions): RemoteBuildClient {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const requestTimeoutMs = opts.requestTimeoutMs ?? 30_000;
  const baseUrl = opts.baseUrl.replace(/\/$/, '');

  async function request(
    method: string,
    pathAndQuery: string,
    body?: Buffer,
  ): Promise<{ status: number; buffer: Buffer; contentType: string }> {
    const payload = body ?? Buffer.alloc(0);
    const headers: Record<string, string> = {
      ...buildAuthHeaders({
        token: opts.token,
        method,
        path: signaturePath(baseUrl, pathAndQuery),
        body: payload,
        now: now(),
      }),
      accept: 'application/json, application/zip',
    };
    if (payload.length > 0) headers['content-type'] = 'application/json';

    let response: Response;
    try {
      response = await fetchImpl(joinUrl(baseUrl, pathAndQuery), {
        method,
        headers,
        body: payload.length > 0 ? payload : undefined,
        signal: AbortSignal.timeout(requestTimeoutMs),
      });
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new RemoteBuildError(
          'timeout',
          `The build worker did not respond in time. ${NOT_ON_APP_SERVER}`,
        );
      }
      throw new RemoteBuildError('unreachable', `The build worker could not be reached. ${NOT_ON_APP_SERVER}`);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    return {
      status: response.status,
      buffer,
      contentType: response.headers.get('content-type') ?? '',
    };
  }

  function authRejected(): RemoteBuildError {
    return new RemoteBuildError(
      'auth',
      `The build worker rejected the request. Check BUILD_WORKER_TOKEN. ${NOT_ON_APP_SERVER}`,
    );
  }

  async function requestJson<T>(method: string, pathAndQuery: string, body?: Buffer, fallback?: string): Promise<T> {
    const res = await request(method, pathAndQuery, body);
    const parsed = await readJson(res.buffer);
    if (res.status === 401 || res.status === 403) {
      throw authRejected();
    }
    if (res.status >= 400) {
      const detail = safeServerError(parsed, fallback ?? 'The build worker rejected the build.');
      if (res.status === 413) {
        throw new RemoteBuildError('rejected', `The project is too large for the build worker. ${NOT_ON_APP_SERVER}`);
      }
      throw new RemoteBuildError('rejected', `${detail} ${NOT_ON_APP_SERVER}`.replace(/\s+/g, ' ').trim());
    }
    if (parsed === null) {
      throw new RemoteBuildError('protocol', `The build worker returned a response that was not JSON. ${NOT_ON_APP_SERVER}`);
    }
    return parsed as T;
  }

  return {
    async submit(body) {
      if (!WORKER_BUILD_ID_RE.test(body.id)) {
        throw new RemoteBuildError('protocol', `Build id was rejected. ${NOT_ON_APP_SERVER}`);
      }
      const payload = Buffer.from(JSON.stringify(body));
      const accepted = await requestJson<{ id?: string }>('POST', '/v1/builds', payload, 'The build worker did not accept the build.');
      if (accepted.id !== body.id) {
        throw new RemoteBuildError('protocol', `The build worker accepted a different build id. ${NOT_ON_APP_SERVER}`);
      }
      return { id: body.id };
    },
    async getStatus(id) {
      return requestJson<WorkerBuildSnapshot>('GET', `/v1/builds/${id}`, undefined, 'The build worker lost the build.');
    },
    async getLogs(id, offset) {
      return requestJson<WorkerLogPage>(
        'GET',
        `/v1/builds/${id}/logs?offset=${encodeURIComponent(String(offset))}`,
      );
    },
    async getArtifact(id) {
      const res = await request('GET', `/v1/builds/${id}/artifact`);
      if (res.status === 401 || res.status === 403) throw authRejected();
      if (res.status >= 400) {
        const parsed = await readJson(res.buffer);
        const detail = safeServerError(parsed, 'Build output is not ready.');
        throw new RemoteBuildError('rejected', `${detail} ${NOT_ON_APP_SERVER}`);
      }
      return unzipBuildOutput(res.buffer);
    },
    async cancel(id) {
      const res = await request('DELETE', `/v1/builds/${id}`);
      if (res.status === 401 || res.status === 403) throw authRejected();
      if (res.status === 404) return;
      if (res.status >= 400) {
        throw new RemoteBuildError('rejected', `The build worker could not cancel the build. ${NOT_ON_APP_SERVER}`);
      }
    },
  };
}

export function encodeBuildFiles(files: DeployFile[]): WorkerBuildFile[] {
  return files.map((file) => ({
    path: file.path,
    contentBase64: file.buffer.toString('base64'),
  }));
}

/** Unzip a worker artifact. Entries that escape the archive root are dropped. */
export function unzipBuildOutput(buffer: Buffer): DeployFile[] {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new RemoteBuildError('protocol', `The build worker returned an unreadable artifact. ${NOT_ON_APP_SERVER}`);
  }
  const out: DeployFile[] = [];
  let total = 0;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const rel = entry.entryName.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || pathEscapes(rel) || shouldIgnoreFile(rel)) continue;
    const data = entry.getData();
    total += data.length;
    if (out.length + 1 > MAX_OUTPUT_FILES) {
      throw new RemoteBuildError('rejected', `Build output has more than ${MAX_OUTPUT_FILES} files. ${NOT_ON_APP_SERVER}`);
    }
    if (total > MAX_OUTPUT_BYTES) {
      throw new RemoteBuildError('rejected', `Build output exceeds the 1 GB limit. ${NOT_ON_APP_SERVER}`);
    }
    out.push({ buffer: data, path: rel, mimeType: getMimeType(rel) });
  }
  if (out.length === 0) {
    throw new RemoteBuildError('protocol', `The build worker returned an empty artifact. ${NOT_ON_APP_SERVER}`);
  }
  return out;
}

function pathEscapes(rel: string): boolean {
  if (rel.startsWith('/') || /^[A-Za-z]:/.test(rel)) return true;
  return rel.split('/').some((seg) => seg === '..' || seg === '');
}

export interface RunRemoteBuildOptions {
  baseUrl: string;
  token: string;
  packageManager: PackageManager;
  files: DeployFile[];
  onLog?: (chunk: string) => void;
  onStatus?: (status: BuildStatus) => void;
  onSecurity?: (security: BuildSecurityDisclosure) => void;
  fetchImpl?: typeof fetch;
  now?: () => number;
  requestTimeoutMs?: number;
  pollIntervalMs?: number;
  overallTimeoutMs?: number;
  client?: RemoteBuildClient;
}

export type RunRemoteBuildResult =
  | { ok: true; files: DeployFile[]; outputDir: string }
  | { ok: false; error: string };

const DEFAULT_OVERALL_TIMEOUT_MS = 11 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(err: unknown): string {
  if (err instanceof RemoteBuildError) return err.message;
  return `The build worker could not be reached. ${NOT_ON_APP_SERVER}`;
}

function isImmediateFailure(err: unknown): boolean {
  return err instanceof RemoteBuildError && (err.kind === 'auth' || err.kind === 'protocol' || err.kind === 'rejected');
}

/**
 * Submit a build and wait until the worker finishes, times out, or becomes
 * unreachable. Cancellation is best-effort when we stop waiting.
 */
export async function runRemoteBuild(opts: RunRemoteBuildOptions): Promise<RunRemoteBuildResult> {
  const client =
    opts.client ??
    createRemoteBuildClient({
      baseUrl: opts.baseUrl,
      token: opts.token,
      fetchImpl: opts.fetchImpl,
      now: opts.now,
      requestTimeoutMs: opts.requestTimeoutMs,
    });
  const id = crypto.randomBytes(16).toString('hex');
  const pollIntervalMs = opts.pollIntervalMs ?? 1000;
  const deadline = Date.now() + (opts.overallTimeoutMs ?? DEFAULT_OVERALL_TIMEOUT_MS);

  try {
    await client.submit({
      id,
      packageManager: opts.packageManager,
      files: encodeBuildFiles(opts.files),
    });
  } catch (err) {
    await client.cancel(id).catch(() => {});
    return { ok: false, error: errorMessage(err) };
  }

  let offset = 0;
  let failures = 0;
  while (Date.now() < deadline) {
    let snapshot: WorkerBuildSnapshot;
    try {
      snapshot = await client.getStatus(id);
      failures = 0;
    } catch (err) {
      failures += 1;
      if (isImmediateFailure(err) || failures >= 3) {
        await client.cancel(id).catch(() => {});
        return { ok: false, error: errorMessage(err) };
      }
      await sleep(pollIntervalMs);
      continue;
    }

    if (snapshot.security) opts.onSecurity?.(snapshot.security);
    try {
      const page = await client.getLogs(id, offset);
      if (page.text) opts.onLog?.(page.text);
      offset = page.nextOffset;
    } catch {
      // Status is the source of truth; a single log poll failure is retried next loop.
    }

    if (snapshot.status === 'FAILED') {
      return { ok: false, error: snapshot.error || 'Build failed.' };
    }
    if (snapshot.status === 'DONE') {
      try {
        const page = await client.getLogs(id, offset);
        if (page.text) opts.onLog?.(page.text);
        const files = await client.getArtifact(id);
        return { ok: true, files, outputDir: snapshot.outputDir || 'dist' };
      } catch (err) {
        return { ok: false, error: errorMessage(err) };
      }
    }
    opts.onStatus?.(snapshot.status);
    await sleep(pollIntervalMs);
  }

  await client.cancel(id).catch(() => {});
  return { ok: false, error: `The build worker timed out. ${NOT_ON_APP_SERVER}` };
}
