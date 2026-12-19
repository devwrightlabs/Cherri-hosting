/**
 * API-side client for the isolated build worker.
 *
 * Sends the source zip, polls status, and downloads the output zip. Every
 * request is HMAC-signed. This module does not spawn a local build and does
 * not read or forward Cherri secrets.
 */

import { DeployFile } from '../utils/deployFiles';
import { signedHeaders } from './buildWorkerAuth';
import { unzipArchive, zipSourceFiles, ArchiveRejectedError } from './buildWorkerArchive';
import { maxSourceBytes } from './buildWorkerConfig';
import type { BuildOutput, BuildStatus, PackageManager } from './buildService';
import type { BuildSecurityDisclosure } from './buildSecurity';

export const REMOTE_BUILD_DEADLINE_MS = 11 * 60 * 1000;

export type RemoteBuildResult =
  | {
      ok: true;
      output: BuildOutput;
      security?: BuildSecurityDisclosure;
      logs: string;
    }
  | { ok: false; error: string; security?: BuildSecurityDisclosure; logs: string };

interface StatusBody {
  jobId?: string;
  status?: BuildStatus;
  error?: string;
  logs?: string;
  outputDir?: string;
  packageManager?: PackageManager;
  security?: BuildSecurityDisclosure;
}

function joinUrl(baseUrl: string, path: string): URL {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return new URL(path.replace(/^\//, ''), base);
}

async function signedFetch(input: {
  secret: string;
  method: 'GET' | 'POST';
  url: URL;
  packageManager?: string;
  body?: Buffer;
  timeoutMs: number;
}): Promise<Response> {
  const body = input.body ?? Buffer.alloc(0);
  const headers = signedHeaders({
    secret: input.secret,
    method: input.method,
    path: input.url.pathname,
    packageManager: input.packageManager,
    body,
  });
  if (input.method === 'POST') headers['content-type'] = 'application/zip';
  return fetch(input.url, {
    method: input.method,
    headers,
    body: input.method === 'POST' ? body : undefined,
    signal: AbortSignal.timeout(input.timeoutMs),
  });
}

async function errorMessage(res: Response): Promise<string> {
  if (res.status === 401) {
    return 'The build worker rejected the request. BUILD_WORKER_SECRET must match on the API and the worker.';
  }
  if (res.status === 413) {
    return 'The project is too large for the build worker.';
  }
  if (res.status === 429) {
    return 'The build worker is already running another build.';
  }
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error.length > 0 && data.error.length < 400) {
      return data.error;
    }
  } catch {
    // non-JSON body — fall through to the status line
  }
  return `Build worker returned HTTP ${res.status}.`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Run one build on the remote worker. Throws only on programmer errors;
 * transport and protocol failures come back as `{ ok: false }`.
 */
export async function runRemoteBuild(opts: {
  baseUrl: string;
  secret: string;
  jobId: string;
  packageManager: PackageManager;
  files: DeployFile[];
  onLog?: (logs: string) => void;
  onStatus?: (status: BuildStatus) => void;
  pollIntervalMs?: number;
  deadlineMs?: number;
}): Promise<RemoteBuildResult> {
  const archive = zipSourceFiles(opts.files);
  const limit = maxSourceBytes();
  if (archive.length > limit) {
    return {
      ok: false,
      logs: '',
      error: 'The project is too large for the build worker.',
    };
  }
  if (archive.length === 0) {
    return { ok: false, logs: '', error: 'Nothing left to build after secret files were removed.' };
  }

  const jobPath = `v1/jobs/${opts.jobId}`;
  let post: Response;
  try {
    post = await signedFetch({
      secret: opts.secret,
      method: 'POST',
      url: joinUrl(opts.baseUrl, jobPath),
      packageManager: opts.packageManager,
      body: archive,
      timeoutMs: 120_000,
    });
  } catch {
    return {
      ok: false,
      logs: '',
      error:
        'Could not reach the isolated build worker. The build was not run on the API server.',
    };
  }
  if (post.status !== 202 && post.status !== 200) {
    return { ok: false, logs: '', error: await errorMessage(post) };
  }

  const deadline = Date.now() + (opts.deadlineMs ?? REMOTE_BUILD_DEADLINE_MS);
  const interval = opts.pollIntervalMs ?? 1000;
  let lastLogs = '';
  let security: BuildSecurityDisclosure | undefined;

  while (Date.now() < deadline) {
    let statusRes: Response;
    try {
      statusRes = await signedFetch({
        secret: opts.secret,
        method: 'GET',
        url: joinUrl(opts.baseUrl, jobPath),
        timeoutMs: 20_000,
      });
    } catch {
      return {
        ok: false,
        logs: lastLogs,
        security,
        error:
          'Lost contact with the isolated build worker. The build was not run on the API server.',
      };
    }
    if (statusRes.status === 404) {
      return {
        ok: false,
        logs: lastLogs,
        security,
        error: 'The build worker lost this job (it may have restarted). Start the build again.',
      };
    }
    if (!statusRes.ok) {
      return { ok: false, logs: lastLogs, security, error: await errorMessage(statusRes) };
    }

    const body = (await statusRes.json()) as StatusBody;
    if (typeof body.logs === 'string') {
      lastLogs = body.logs;
      opts.onLog?.(body.logs);
    }
    if (body.security) security = body.security;
    if (body.status) opts.onStatus?.(body.status);

    if (body.status === 'FAILED') {
      return {
        ok: false,
        logs: lastLogs,
        security,
        error: body.error?.trim() || 'The build failed on the isolated worker.',
      };
    }
    if (body.status === 'DONE') {
      const outputDir = body.outputDir?.trim();
      const packageManager = body.packageManager ?? opts.packageManager;
      if (!outputDir) {
        return {
          ok: false,
          logs: lastLogs,
          security,
          error: 'The build worker finished without reporting an output folder.',
        };
      }
      let artifact: Response;
      try {
        artifact = await signedFetch({
          secret: opts.secret,
          method: 'GET',
          url: joinUrl(opts.baseUrl, `${jobPath}/artifact`),
          timeoutMs: 120_000,
        });
      } catch {
        return {
          ok: false,
          logs: lastLogs,
          security,
          error: 'Could not download the build output from the isolated worker.',
        };
      }
      if (!artifact.ok) {
        return { ok: false, logs: lastLogs, security, error: await errorMessage(artifact) };
      }
      const bytes = Buffer.from(await artifact.arrayBuffer());
      try {
        const files = unzipArchive(bytes, limit);
        return {
          ok: true,
          logs: lastLogs,
          security,
          output: { files, outputDir, packageManager },
        };
      } catch (err) {
        const message =
          err instanceof ArchiveRejectedError
            ? err.message
            : 'The build worker returned an output archive that could not be read.';
        return { ok: false, logs: lastLogs, security, error: message };
      }
    }

    await sleep(interval);
  }

  return {
    ok: false,
    logs: lastLogs,
    security,
    error: 'The isolated build worker did not finish before the deadline.',
  };
}
