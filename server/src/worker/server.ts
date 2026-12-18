/**
 * Isolated build worker HTTP service.
 *
 * This process is the only place untrusted install/build commands run when the
 * app is configured for remote builds. It must be started without the main
 * app's secrets (see assertWorkerEnvironment). It does not import the database,
 * Pi, Pinata, or signing modules.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import AdmZip from 'adm-zip';
import { logger } from '../utils/logger';
import { DeployFile, getMimeType, shouldIgnoreFile } from '../utils/deployFiles';
import {
  executeProjectBuild,
  type ExecuteBuildResult,
} from '../services/buildExecutor';
import { getWorkerBuildSecurityDisclosure, type BuildSecurityDisclosure } from '../services/buildSecurity';
import type { BuildStatus, PackageManager } from '../services/buildTypes';
import { isPackageManager } from '../services/buildTypes';
import { DEFAULT_MAX_SKEW_MS, verifyWorkerRequest } from './auth';
import {
  WORKER_BUILD_ID_RE,
  type WorkerBuildSnapshot,
  type WorkerBuildSubmit,
  type WorkerLogPage,
} from './protocol';

const MAX_SOURCE_FILES = 5000;
const MAX_SOURCE_BYTES = 1024 * 1024 * 1024;
const JOB_TTL_MS = 30 * 60 * 1000;

export interface WorkerExecutorInput {
  packageManager: PackageManager;
  files: DeployFile[];
  signal: AbortSignal;
  onLog: (chunk: string) => void;
  onStatus: (status: BuildStatus) => void;
}

export type WorkerExecutor = (input: WorkerExecutorInput) => Promise<
  | { ok: true; files: DeployFile[]; outputDir: string; security?: BuildSecurityDisclosure }
  | { ok: false; error: string; security?: BuildSecurityDisclosure }
>;

export interface BuildWorkerAppOptions {
  token: string;
  now?: () => number;
  maxSkewMs?: number;
  maxBodyBytes?: number;
  executor?: WorkerExecutor;
}

interface WorkerJob {
  id: string;
  packageManager: PackageManager;
  status: BuildStatus;
  error?: string;
  outputDir?: string;
  security?: BuildSecurityDisclosure;
  log: string;
  source: DeployFile[];
  output?: DeployFile[];
  createdAt: number;
  updatedAt: number;
  abort: AbortController;
}

interface RawRequest extends Request {
  rawBody?: Buffer;
}

const defaultExecutor: WorkerExecutor = async (input) => {
  const result: ExecuteBuildResult = await executeProjectBuild({
    packageManager: input.packageManager,
    files: input.files,
    signal: input.signal,
    onLog: input.onLog,
    onStatus: (status) => input.onStatus(status),
    isolation: 'worker',
  });
  return result;
};

function snapshot(job: WorkerJob): WorkerBuildSnapshot {
  return {
    id: job.id,
    status: job.status,
    packageManager: job.packageManager,
    error: job.error,
    outputDir: job.outputDir,
    security: job.security,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

function decodeFiles(body: WorkerBuildSubmit): { ok: true; files: DeployFile[] } | { ok: false; status: number; error: string } {
  if (!Array.isArray(body.files) || body.files.length === 0) {
    return { ok: false, status: 400, error: 'files must be a non-empty array.' };
  }
  if (body.files.length > MAX_SOURCE_FILES) {
    return { ok: false, status: 413, error: 'Too many source files.' };
  }
  const files: DeployFile[] = [];
  let total = 0;
  for (const file of body.files) {
    if (!file || typeof file.path !== 'string' || typeof file.contentBase64 !== 'string') {
      return { ok: false, status: 400, error: 'Each file needs a path and base64 content.' };
    }
    const encoded = file.contentBase64.replace(/\s/g, '');
    if (encoded.length > 0 && !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) {
      return { ok: false, status: 400, error: 'File content is not valid base64.' };
    }
    const buffer = Buffer.from(encoded, 'base64');
    total += buffer.length;
    if (total > MAX_SOURCE_BYTES) {
      return { ok: false, status: 413, error: 'Source exceeds the worker size limit.' };
    }
    files.push({
      path: file.path.replace(/\\/g, '/'),
      buffer,
      mimeType: getMimeType(file.path),
    });
  }
  return { ok: true, files };
}

function zipOutput(files: DeployFile[]): Buffer {
  const zip = new AdmZip();
  for (const file of files) {
    const rel = file.path.replace(/\\/g, '/');
    if (!rel || rel.split('/').some((seg) => seg === '..' || seg === '')) continue;
    if (shouldIgnoreFile(rel)) continue;
    zip.addFile(rel, file.buffer);
  }
  return zip.toBuffer();
}

export function createBuildWorkerApp(opts: BuildWorkerAppOptions): {
  app: express.Express;
  stop: () => void;
} {
  const now = opts.now ?? Date.now;
  const maxSkewMs = opts.maxSkewMs ?? DEFAULT_MAX_SKEW_MS;
  const executor = opts.executor ?? defaultExecutor;
  const jobs = new Map<string, WorkerJob>();
  const nonces = new Map<string, number>();
  const queue: string[] = [];
  let running = false;

  const app = express();
  app.disable('x-powered-by');
  app.use(
    express.json({
      limit: opts.maxBodyBytes ?? 1024 * 1024,
      verify: (req, _res, buf) => {
        (req as RawRequest).rawBody = Buffer.from(buf);
      },
    }),
  );

  app.get('/health', (_req, res) => {
    res.json({ ok: true, role: 'build-worker' });
  });

  app.use('/v1', (req: RawRequest, res, next) => {
    const ok = verifyWorkerRequest({
      method: req.method,
      path: req.originalUrl,
      body: req.rawBody ?? Buffer.alloc(0),
      headers: req.headers,
      token: opts.token,
      now: now(),
      maxSkewMs,
      consumeNonce: (nonce, expiresAt) => {
        const clock = now();
        for (const [seen, exp] of nonces) {
          if (exp <= clock) nonces.delete(seen);
        }
        if (nonces.has(nonce)) return false;
        nonces.set(nonce, expiresAt);
        return true;
      },
    });
    if (!ok) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    next();
  });

  const pump = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      while (queue.length > 0) {
        const id = queue.shift()!;
        const job = jobs.get(id);
        if (!job || job.status === 'FAILED' || job.status === 'DONE') continue;
        await runJob(job);
      }
    } finally {
      running = false;
      if (queue.length > 0) void pump();
    }
  };

  const runJob = async (job: WorkerJob): Promise<void> => {
    try {
      const result = await executor({
        packageManager: job.packageManager,
        files: job.source,
        signal: job.abort.signal,
        onLog: (chunk) => {
          job.log += chunk;
          job.updatedAt = Date.now();
        },
        onStatus: (status) => {
          if (job.abort.signal.aborted) return;
          if (status === 'DONE' || status === 'FAILED') return;
          job.status = status;
          job.updatedAt = Date.now();
        },
      });
      job.source = [];
      job.security = result.security ?? getWorkerBuildSecurityDisclosure();
      if (!result.ok) {
        job.status = 'FAILED';
        job.error = result.error || 'Build failed.';
        job.updatedAt = Date.now();
        return;
      }
      job.output = result.files;
      job.outputDir = result.outputDir;
      job.status = 'DONE';
      job.updatedAt = Date.now();
    } catch (err) {
      logger.error('Build worker job crashed', { jobId: job.id, error: (err as Error).message });
      job.source = [];
      job.status = 'FAILED';
      job.error = 'The build worker hit an unexpected error.';
      job.updatedAt = Date.now();
    }
  };

  app.post('/v1/builds', (req, res) => {
    const body = req.body as Partial<WorkerBuildSubmit> | null;
    if (!body || typeof body !== 'object') {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }
    if (typeof body.id !== 'string' || !WORKER_BUILD_ID_RE.test(body.id)) {
      res.status(400).json({ error: 'Build id must be 32 hex characters.' });
      return;
    }
    if (jobs.has(body.id)) {
      res.status(409).json({ error: 'A build with that id already exists.' });
      return;
    }
    if (!isPackageManager(body.packageManager)) {
      res.status(400).json({ error: 'packageManager must be npm, pnpm, yarn, or bun.' });
      return;
    }
    const decoded = decodeFiles(body as WorkerBuildSubmit);
    if (!decoded.ok) {
      res.status(decoded.status).json({ error: decoded.error });
      return;
    }
    const createdAt = Date.now();
    const job: WorkerJob = {
      id: body.id,
      packageManager: body.packageManager,
      status: 'QUEUED',
      log: '',
      source: decoded.files,
      createdAt,
      updatedAt: createdAt,
      abort: new AbortController(),
    };
    jobs.set(job.id, job);
    queue.push(job.id);
    void pump();
    res.status(202).json({ id: job.id, status: 'QUEUED' });
  });

  app.get('/v1/builds/:id/logs', (req, res) => {
    const job = jobs.get(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    const raw = typeof req.query.offset === 'string' ? req.query.offset : '0';
    if (!/^\d+$/.test(raw)) {
      res.status(400).json({ error: 'offset must be a non-negative integer.' });
      return;
    }
    const offset = Number(raw);
    const text = offset >= job.log.length ? '' : job.log.slice(offset);
    const page: WorkerLogPage = {
      offset,
      nextOffset: job.log.length,
      text,
      complete: job.status === 'DONE' || job.status === 'FAILED',
    };
    res.json(page);
  });

  app.get('/v1/builds/:id/artifact', (req, res) => {
    const job = jobs.get(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    if (job.status !== 'DONE' || !job.output) {
      res.status(409).json({ error: 'Build output is not ready.' });
      return;
    }
    const zip = zipOutput(job.output);
    res.setHeader('content-type', 'application/zip');
    res.status(200).send(zip);
  });

  app.delete('/v1/builds/:id', (req, res) => {
    const job = jobs.get(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    if (job.status !== 'DONE' && job.status !== 'FAILED') {
      job.abort.abort();
      job.status = 'FAILED';
      job.error = 'Build cancelled.';
      job.log += '\n✖ Build cancelled.';
      job.updatedAt = Date.now();
    }
    res.json(snapshot(job));
  });

  app.get('/v1/builds/:id', (req, res) => {
    const job = jobs.get(String(req.params.id));
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    res.json(snapshot(job));
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const typed = err as { type?: string; status?: number };
    if (typed?.type === 'entity.too.large' || typed?.status === 413) {
      res.status(413).json({ error: 'Build source exceeds the worker body limit.' });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: 'Request body must be JSON.' });
      return;
    }
    logger.error('Build worker request failed', { error: err instanceof Error ? err.message : 'unknown' });
    res.status(500).json({ error: 'Build worker error.' });
  });

  const sweep = setInterval(() => {
    const clock = Date.now();
    for (const [id, job] of jobs) {
      const done = job.status === 'DONE' || job.status === 'FAILED';
      if (done && clock - job.updatedAt > JOB_TTL_MS) jobs.delete(id);
    }
    for (const [nonce, exp] of nonces) {
      if (exp <= clock) nonces.delete(nonce);
    }
  }, 60_000);
  sweep.unref?.();

  return {
    app,
    stop: () => {
      clearInterval(sweep);
      for (const job of jobs.values()) {
        if (job.status !== 'DONE' && job.status !== 'FAILED') job.abort.abort();
      }
    },
  };
}
