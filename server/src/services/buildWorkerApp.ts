/**
 * HTTP surface of the isolated build worker.
 *
 * Accepts HMAC-signed source archives, runs the build executor (the real
 * pipeline, unless a test injects one), and serves status plus the output
 * zip. This module does not import the database, Pinata, or Pi clients.
 */

import express, { type NextFunction, type Request, type Response } from 'express';
import { executeUserBuild, type BuildOutput, type BuildRunSession, type BuildStatus, type PackageManager } from './buildService';
import {
  PACKAGE_MANAGER_HEADER,
  SIGNATURE_HEADER,
  TIMESTAMP_HEADER,
  isStrongWorkerSecret,
  verifySignedRequest,
} from './buildWorkerAuth';
import { unzipArchive, zipSourceFiles, ArchiveRejectedError } from './buildWorkerArchive';
import { maxSourceBytes } from './buildWorkerConfig';
import type { BuildSecurityDisclosure } from './buildSecurity';

const JOB_ID = /^[a-f0-9]{16,64}$/;
const PACKAGE_MANAGERS = new Set<PackageManager>(['npm', 'pnpm', 'yarn', 'bun']);

export type BuildExecutor = (session: BuildRunSession) => Promise<BuildOutput | null>;

interface WorkerJob extends BuildRunSession {
  output?: BuildOutput;
  createdAt: number;
}

export interface BuildWorkerAppOptions {
  secret?: string;
  executor?: BuildExecutor;
  maxSourceBytes?: number;
  now?: () => number;
}

function publicStatus(job: WorkerJob) {
  return {
    jobId: job.id,
    status: job.status,
    error: job.error,
    logs: job.logLines.join('\n'),
    outputDir: job.output?.outputDir,
    packageManager: job.packageManager,
    security: job.security,
  };
}

export function createBuildWorkerApp(options: BuildWorkerAppOptions = {}): express.Express {
  const secret = (options.secret ?? process.env.BUILD_WORKER_SECRET ?? '').trim();
  const executor = options.executor ?? executeUserBuild;
  const sourceLimit = options.maxSourceBytes ?? maxSourceBytes();
  const now = options.now ?? Date.now;
  const jobs = new Map<string, WorkerJob>();
  let activeJobId: string | null = null;

  const app = express();
  app.disable('x-powered-by');

  app.get('/health', (_req, res) => {
    res.status(200).json({ ok: true, role: 'build-worker' });
  });

  function requireSignature(req: Request, res: Response, next: NextFunction): void {
    if (!isStrongWorkerSecret(secret)) {
      res.status(503).json({ error: 'Build worker secret is not configured.' });
      return;
    }
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const verdict = verifySignedRequest({
      secret,
      timestamp: req.get(TIMESTAMP_HEADER),
      signature: req.get(SIGNATURE_HEADER),
      method: req.method,
      path: req.path,
      packageManager: req.get(PACKAGE_MANAGER_HEADER) ?? '',
      body,
      now: now(),
    });
    if (!verdict.ok) {
      res.status(401).json({ error: 'Unauthorized', failure: verdict.failure });
      return;
    }
    next();
  }

  function jobIdFrom(req: Request, res: Response): string | null {
    const jobId = req.params.jobId;
    if (typeof jobId !== 'string' || !JOB_ID.test(jobId)) {
      res.status(400).json({ error: 'Invalid build id.' });
      return null;
    }
    return jobId;
  }

  app.post(
    '/v1/jobs/:jobId',
    express.raw({ type: () => true, limit: sourceLimit }),
    requireSignature,
    (req, res) => {
      const jobId = jobIdFrom(req, res);
      if (!jobId) return;
      const existing = jobs.get(jobId);
      if (existing) {
        res.status(200).json(publicStatus(existing));
        return;
      }
      if (activeJobId) {
        res.status(429).json({ error: 'Build worker is already running a build.' });
        return;
      }
      const packageManager = (req.get(PACKAGE_MANAGER_HEADER) ?? '') as PackageManager;
      if (!PACKAGE_MANAGERS.has(packageManager)) {
        res.status(400).json({ error: 'Missing or unknown package manager.' });
        return;
      }
      const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      let files;
      try {
        files = unzipArchive(raw, sourceLimit);
      } catch (err) {
        const message =
          err instanceof ArchiveRejectedError ? err.message : 'Could not read the source archive.';
        res.status(400).json({ error: message });
        return;
      }

      const job: WorkerJob = {
        id: jobId,
        packageManager,
        status: 'QUEUED',
        logLines: [],
        updatedAt: Date.now(),
        createdAt: Date.now(),
        files,
      };
      jobs.set(jobId, job);
      activeJobId = jobId;
      res.status(202).json(publicStatus(job));

      void (async () => {
        try {
          const output = await executor(job);
          if (!job.security) {
            job.security = fallbackSecurity();
          }
          if (output && job.status !== 'FAILED') {
            job.output = output;
            job.status = 'DONE';
            job.updatedAt = Date.now();
          } else if (job.status !== 'FAILED') {
            job.error = job.error ?? 'The build failed on the isolated worker.';
            job.status = 'FAILED';
            job.updatedAt = Date.now();
          }
        } catch {
          job.error = 'The build worker hit an unexpected error.';
          job.status = 'FAILED';
          job.updatedAt = Date.now();
        } finally {
          job.files = [];
          if (activeJobId === jobId) activeJobId = null;
        }
      })();
    },
  );

  app.get('/v1/jobs/:jobId', requireSignature, (req, res) => {
    const jobId = jobIdFrom(req, res);
    if (!jobId) return;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    res.json(publicStatus(job));
  });

  app.get('/v1/jobs/:jobId/artifact', requireSignature, (req, res) => {
    const jobId = jobIdFrom(req, res);
    if (!jobId) return;
    const job = jobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Build not found.' });
      return;
    }
    if (job.status !== 'DONE' || !job.output) {
      res.status(409).json({ error: 'Build output is not ready.' });
      return;
    }
    const zip = zipSourceFiles(job.output.files);
    res.setHeader('content-type', 'application/zip');
    res.status(200).send(zip);
  });

  app.use((err: { type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Source archive exceeds the build worker limit.' });
      return;
    }
    next(err);
  });

  const sweep = setInterval(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, job] of jobs) {
      const done = job.status === 'DONE' || job.status === 'FAILED';
      if (done && job.updatedAt < cutoff) jobs.delete(id);
    }
  }, 5 * 60 * 1000);
  sweep.unref?.();

  return app;
}

function fallbackSecurity(): BuildSecurityDisclosure {
  return {
    dependencyPolicy: 'balanced',
    installScriptsBlocked: true,
    containerized: true,
    runner: 'remote-worker',
    resourceLimits: {
      cpuSeconds: 0,
      maxFileBytes: 0,
      maxProcesses: 0,
      addressSpaceBytes: 0,
    },
  };
}

export function listenPort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return 4100;
  if (!/^\d+$/.test(raw.trim())) {
    throw new Error('PORT is invalid.');
  }
  const n = Number(raw.trim());
  if (n > 65535) throw new Error('PORT is invalid.');
  return n;
}

export type { BuildStatus };
