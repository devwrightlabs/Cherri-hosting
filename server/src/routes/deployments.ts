import { Router, Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
  requireAttestation,
  AttestationRequiredError,
  buildAttestationData,
  validateAttestationPayload,
} from '../services/attestation';
import { scanContent } from '../services/safety/contentScanner';
import { actionForScanVerdict, presentOwnerDeployment } from '../services/safety/contentReviewPolicy';
import { flagSuspiciousDeployment } from '../services/safety/contentReviewService';
import { scanAndPersist, filesFromSingle } from '../services/security/scanReports';
import { enforceProjectQuotaOrRespond } from '../middleware/projectQuota';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { prisma } from '../utils/prismaClient';
import { describePinError } from '../services/ipfs';
import { logger } from '../utils/logger';
import {
  CloudflareHostingProvider,
  HybridHostingService,
  PinataIpfsProvider,
} from '../services/hosting';
import { InMemoryVersionStore } from '../services/hosting/versionStore';
import { isRailwayConfigured } from '../services/railway';
import {
  provisionBackend,
  resolveCustomerBackendUrl,
  resolveInjectableBackendUrlForProject,
} from '../services/provisioningService';
import { injectCherriRuntimeConfig } from '../utils/frontendConfig';
import {
  hardenStaticBundle,
  verifyReferencedAssets,
  WhiteScreenRiskError,
} from '../utils/staticHardening';
import { getRouteParam } from '../utils/routeParams';
import { liveUrlForCid, withLiveUrl } from '../utils/gateway';
import { syncProjectContentTarget } from '../services/domain/routingService';
import { hostingSlugForProject, publishHostRoute, publishSlugRoute } from '../services/domain/hostIndex';
import { assertProjectRole } from '../middleware/requireProjectRole';
import { resolveProjectAccess } from '../services/projectAccess';
import { createProjectBackup } from '../services/projectBackupService';
import { maxUploadBytesForTier, TIER2_MAX_UPLOAD_BYTES } from '../utils/constants';
import {
  DeployFile,
  getMimeType,
  extractZipToFiles,
  detectProjectType,
  detectBackendNeed,
  detectMonorepo,
  resolveDeployable,
  scanPiSdk,

  injectPiSdkIntoHtml,
  shouldIgnoreFile,
  UploadTooLargeError,
} from '../utils/deployFiles';
import { normalizePiEnv } from '../utils/piEnv';
import {
  createStage,
  claimStage,
  releaseStage,
  deleteStage,
  mutateStage,
} from '../services/stagingStore';
import {
  enqueueBuild,
  getBuildJob,
  getBuildLogs,
  getLatestBuildLogsForProject,
  hasActiveBuild,
  detectPackageManager,
  readBuildScript,
  type BuildFinalizer,
} from '../services/buildService';
import {
  initDeploymentTimeline,
  startStep,
  completeStep,
  skipStep,
  failDeploymentTimeline,
  markDeploymentLive,
  appendLog,
  appendLogLines,
  getDeploymentLogs,
  formatDeploymentLogFile,
  DeploymentLogError,
} from '../services/deploymentLogService';
import {
  createVersionedDeployment,
  promoteDeploymentToActive,
  rollbackDeployment,
  DeploymentVersionError,
} from '../services/deploymentVersionService';

export const deploymentsRouter = Router();
deploymentsRouter.use(piAuthMiddleware);

export async function gatePreDeployScan(opts: {
  projectId: string;
  files: DeployFile[];
  trigger: 'UPLOAD' | 'DEPLOY';
  deploymentId?: string | null;
}): Promise<{ blocked: boolean; report: Awaited<ReturnType<typeof scanAndPersist>>['report'] }> {
  const { result, report } = await scanAndPersist(opts);
  return { blocked: result.status === 'BLOCKED', report };
}

function blockedScanPayload(report: Awaited<ReturnType<typeof scanAndPersist>>['report']) {
  return {
    error:
      'This upload was blocked by the pre-deploy security scan. Review the findings, remove the flagged content, and try again.',
    kind: 'predeploy_scan_blocked',
    scan: report,
  };
}

// ─── Multer ──────────────────────────────────────────────────────────────────
// Absolute ceiling = Tier 2 limit (1 GB) — enough for in-memory processing.
// Per-tier business logic enforces lower caps for FREE/TIER1 users.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TIER2_MAX_UPLOAD_BYTES, files: 2000 },
});

// ─── Upload assembly ───────────────────────────────────────────────────────────

interface SingleFile {
  buffer: Buffer;
  name: string;
  mimeType: string;
}

interface AssembledUpload {
  /** Directory upload (ZIP / folder / multi-file) reconstructed with paths. */
  files: DeployFile[] | null;
  /** A lone non-ZIP file (pinned directly). */
  single: SingleFile | null;
}

function detectZip(f: Express.Multer.File): boolean {
  const name = f.originalname.toLowerCase();
  return (
    name.endsWith('.zip') ||
    f.mimetype === 'application/zip' ||
    f.mimetype === 'application/x-zip-compressed' ||
    (f.mimetype === 'application/octet-stream' && name.endsWith('.zip'))
  );
}

export function assembleUpload(
  multerFiles: Express.Multer.File[],
  clientFilePaths: string[] | null,
): AssembledUpload {
  const isZip = multerFiles.length === 1 && detectZip(multerFiles[0]);

  if (isZip) {
    return { files: extractZipToFiles(multerFiles[0].buffer), single: null };
  }

  if (multerFiles.length > 1 || clientFilePaths) {
    // Drop secret/ignored files (.env, keys, node_modules, ...) so a folder
    // upload can never pin them to public IPFS — same guard as ZIP extraction.
    const files: DeployFile[] = multerFiles
      .map((f, i) => {
        const path = clientFilePaths?.[i] ?? f.originalname;
        return { buffer: f.buffer, path, mimeType: getMimeType(path) || f.mimetype };
      })
      .filter((file) => !shouldIgnoreFile(file.path));
    return { files, single: null };
  }

  const only = multerFiles[0];
  // A lone secret/ignored file has nothing deployable — never pin it.
  if (shouldIgnoreFile(only.originalname)) {
    return { files: [], single: null };
  }
  return {
    files: null,
    single: { buffer: only.buffer, name: only.originalname, mimeType: only.mimetype },
  };
}

/** Parse the optional `filePaths` JSON field sent alongside folder uploads. */
function parseFilePaths(raw: unknown): string[] | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as string[]) : null;
  } catch {
    return null;
  }
}

// ─── Shared build-or-stage responder ───────────────────────────────────────────

interface QuotaUser {
  tier: string;
  storageUsed: bigint;
  storageLimit: bigint;
}

// Plain-English guidance for project shapes we detect BEFORE building, so we can
// fail fast with a clear reason instead of running a long, doomed build. These
// only affect MESSAGING + whether the user may proceed — the build engine,
// install/build/output/pin steps are unchanged.
const BACKEND_SHAPE_MESSAGE =
  "This looks like a backend / server app — it needs a running server, not just static files, and there's no build script that would produce a static site. Cherri publishes static sites to IPFS, so there's nothing to host here. Upload a static front-end (a folder with index.html), or deploy just the front-end part of your app.";

const MONOREPO_SHAPE_MESSAGE =
  "This looks like a monorepo / workspace with more than one package. Cherri deploys a single static site, so it usually works best to point it at one app folder (e.g. client, web, or apps/site) and upload just that. You can still build the whole thing anyway if your root build script produces a static site.";

const NO_BUILD_NO_STATIC_MESSAGE =
  'We couldn\'t find anything to deploy: there\'s no build script to run and no static files (like an index.html) to serve. Upload a built site (a folder with index.html — usually dist, build, or out), or a front-end project with a "build" script Cherri can run.';

/**
 * Given an assembled set of upload files, either stage a deployable static site
 * immediately, queue a REAL server-side build, or halt honestly. Shared by the
 * file-upload (/build-stage) and GitHub-import (/import-github) ingestion paths
 * so both reuse the identical staged-deploy + build invariants.
 */
async function respondBuildOrStage(
  res: Response,
  ctx: {
    userId: string;
    projectId: string;
    projectName: string;
    user: QuotaUser;
    allFiles: DeployFile[];
    rawUploadBytes: number;
    /** User chose to proceed past an overridable shape warning (e.g. monorepo). */
    acknowledgeWarnings?: boolean;
  },
): Promise<void> {
  const { userId, projectId, projectName, user, allFiles, rawUploadBytes } = ctx;

  if (allFiles.length === 0) {
    res.status(400).json({ error: 'No deployable files found.' });
    return;
  }

  const ingestScan = await gatePreDeployScan({
    projectId,
    files: allFiles,
    trigger: 'UPLOAD',
  });
  if (ingestScan.blocked) {
    res.status(422).json(blockedScanPayload(ingestScan.report));
    return;
  }

  // Does this project need a server-side backend? PAID tiers can deploy one
  // (a service + database); the front-end still pins to IPFS regardless. The
  // offer is surfaced here; provisioning is enforced server-side on the
  // /backend-deploy route. Free = front-end only.
  const backend = detectBackendNeed(allFiles);
  const backendEligible = user.tier !== 'FREE';
  if (backend.needsBackend) {
    logger.info('Backend need detected', { projectId, backendEligible, reasons: backend.reasons });
  }

  const resolution = resolveDeployable(allFiles);

  // Already a deployable static / pre-built site → stage now, no build.
  if (resolution.deployable) {
    const deployBytes = resolution.files.reduce((acc, f) => acc + f.buffer.length, 0);
    if (user.storageUsed + BigInt(deployBytes) > user.storageLimit) {
      res.status(402).json({
        error: 'Storage quota exceeded. Upgrade to get more IPFS storage.',
        kind: 'storage_limit',
      });
      return;
    }
    const gated = await gatePreDeployScan({
      projectId,
      files: resolution.files,
      trigger: 'UPLOAD',
    });
    if (gated.blocked) {
      res.status(422).json(blockedScanPayload(gated.report));
      return;
    }
    const sdk = scanPiSdk(resolution.files);
    const stage = createStage({
      userId,
      projectId,
      projectName,
      rootPrefix: resolution.rootPrefix,
      entryPoint: resolution.entryPoint as string,
      files: resolution.files,
      totalBytes: deployBytes,
    });
    res.status(200).json({
      needsBuild: false,
      deployable: true,
      scan: gated.report,
      stageId: stage.id,
      projectType: resolution.projectType,
      rootPrefix: resolution.rootPrefix,
      entryPoint: resolution.entryPoint,
      fileCount: resolution.files.length,
      totalBytes: deployBytes,
      fileTree: resolution.files
        .slice(0, 50)
        .map((f) => ({ path: f.path, size: f.buffer.length })),
      sdk,
      needsBackend: backend.needsBackend,
      backendEligible,
      previewPath: `/preview/${stage.id}/`,
    });
    return;
  }

  // ── Not statically deployable → diagnose the project's SHAPE before building.
  // We fail fast with clear guidance instead of running a long, doomed build.
  // (Detection + messaging only — the build engine itself is unchanged.)
  const buildScript = readBuildScript(allFiles);
  const monorepo = detectMonorepo(allFiles);

  /** Emit a `deployable:false` halt with consistent file-tree context. */
  const haltShape = (
    haltReason: string,
    opts: { overridable: boolean; haltKind: string },
  ): void => {
    res.status(200).json({
      needsBuild: false,
      deployable: false,
      haltReason,
      haltKind: opts.haltKind,
      overridable: opts.overridable,
      projectType: resolution.projectType,
      needsBackend: backend.needsBackend,
      backendEligible,
      fileCount: allFiles.length,
      totalBytes: rawUploadBytes,
      fileTree: allFiles
        .slice(0, 50)
        .map((f) => ({ path: f.path, size: f.buffer.length })),
    });
  };

  // (A) Server/backend app with no static build → can't be hosted as a static
  // site. Halt honestly (the gated backend lane is a separate, paid path).
  if (backend.needsBackend && !buildScript) {
    logger.info('Shape halt: backend', { projectId, reasons: backend.reasons });
    haltShape(BACKEND_SHAPE_MESSAGE, { overridable: false, haltKind: 'backend' });
    return;
  }

  // (B) No build script → nothing to build. Explain what Cherri needs, with a
  // monorepo-aware hint when the upload looks like a workspace, and keeping the
  // sharper "unbuilt app" guidance when resolveDeployable detected one.
  if (!buildScript) {
    const unbuilt = resolution.haltKind === 'unbuilt-entry';
    const haltReason = monorepo.isMonorepo
      ? MONOREPO_SHAPE_MESSAGE
      : unbuilt
        ? (resolution.haltReason as string)
        : NO_BUILD_NO_STATIC_MESSAGE;
    const haltKind = monorepo.isMonorepo ? 'monorepo' : unbuilt ? 'unbuilt-entry' : 'no-build';
    haltShape(haltReason, { overridable: false, haltKind });
    return;
  }

  // (C) Has a build script, but the upload looks like a monorepo / workspace.
  // Warn first — Cherri publishes a single static site — but let the user
  // proceed (their root build script may build the whole thing into static output).
  if (monorepo.isMonorepo && ctx.acknowledgeWarnings !== true) {
    logger.info('Shape warning: monorepo', { projectId, reasons: monorepo.reasons });
    haltShape(MONOREPO_SHAPE_MESSAGE, { overridable: true, haltKind: 'monorepo' });
    return;
  }

  if (hasActiveBuild(userId)) {
    res.status(429).json({
      error: 'You already have a build running. Wait for it to finish before starting another.',
    });
    return;
  }

  const packageManager = detectPackageManager(allFiles);

  // Finalizer runs after a successful build: re-check storage quota against the
  // BUILT output and create the stage (same invariants as /stage).
  const finalize: BuildFinalizer = async (output) => {
    const resolved = resolveDeployable(output.files);
    if (!resolved.deployable) {
      return {
        ok: false,
        error: resolved.haltReason ?? 'The build output is not a deployable site.',
      };
    }
    const deployBytes = resolved.files.reduce((acc, f) => acc + f.buffer.length, 0);
    const freshUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!freshUser) return { ok: false, error: 'User not found.' };
    if (freshUser.storageUsed + BigInt(deployBytes) > freshUser.storageLimit) {
      return {
        ok: false,
        error: 'Storage quota exceeded. Upgrade to get more IPFS storage.',
      };
    }
    const gated = await gatePreDeployScan({
      projectId,
      files: resolved.files,
      trigger: 'UPLOAD',
    });
    if (gated.blocked) {
      return {
        ok: false,
        error:
          'The build output was blocked by the pre-deploy security scan. Open the project Security panel for the findings and remediation.',
      };
    }
    const sdk = scanPiSdk(resolved.files);
    const stage = createStage({
      userId,
      projectId,
      projectName,
      rootPrefix: resolved.rootPrefix,
      entryPoint: resolved.entryPoint as string,
      files: resolved.files,
      totalBytes: deployBytes,
    });
    return {
      ok: true,
      stage: {
        stageId: stage.id,
        previewPath: `/preview/${stage.id}/`,
        entryPoint: resolved.entryPoint as string,
        projectType: resolved.projectType,
        fileCount: resolved.files.length,
        totalBytes: deployBytes,
        sdk
      },
    };
  };

  const job = enqueueBuild({
    userId,
    projectId,
    projectName,
    files: allFiles,
    packageManager,
    finalize,
  });

  logger.info('Build queued', { jobId: job.id, projectId, packageManager });
  res.status(202).json({
    needsBuild: true,
    jobId: job.id,
    packageManager,
    needsBackend: backend.needsBackend,
    backendEligible,
  });
}

// ─── GitHub public-repo import (Feature B) ─────────────────────────────────────

interface GitHubRepoRef {
  owner: string;
  repo: string;
  /** Branch / tag / commit pulled from a /tree/<ref> URL, if any. */
  ref?: string;
}

/** Parse an owner/repo (+ optional ref) from common GitHub URL shapes. */
function parseGitHubRepo(input: string): GitHubRepoRef | null {
  const s = input.trim().replace(/\.git$/i, '');
  const urlMatch = s.match(
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s]+)(?:\/tree\/([^\s?#]+))?/i,
  );
  if (urlMatch) {
    return {
      owner: urlMatch[1],
      repo: urlMatch[2],
      ref: urlMatch[3] ? decodeURIComponent(urlMatch[3]) : undefined,
    };
  }
  const shorthand = s.match(/^([\w.-]+)\/([\w.-]+)$/);
  if (shorthand) return { owner: shorthand[1], repo: shorthand[2] };
  return null;
}

type GitHubMetaResult =
  | { ok: true; defaultBranch: string }
  | { ok: false; status: number; error: string };

/** Resolve repo metadata via the public GitHub API (also detects private/404). */
async function fetchGitHubMeta(owner: string, repo: string): Promise<GitHubMetaResult> {
  let resp: globalThis.Response;
  try {
    resp = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      {
        headers: { 'User-Agent': 'Cherri-Hosting', Accept: 'application/vnd.github+json' },
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    return { ok: false, status: 502, error: 'Could not reach GitHub. Check the URL and try again.' };
  }
  if (resp.status === 404) {
    return {
      ok: false,
      status: 404,
      error:
        "Repository not found. If it's private, Cherri can't import it yet — private repos need an access token, which we don't fake.",
    };
  }
  if (resp.status === 403) {
    return {
      ok: false,
      status: 429,
      error: 'GitHub rate limit reached for this server. Please try again in a little while.',
    };
  }
  if (!resp.ok) {
    return { ok: false, status: 502, error: `GitHub returned an error (${resp.status}).` };
  }
  const json = (await resp.json()) as { default_branch?: string; private?: boolean };
  if (json.private) {
    return {
      ok: false,
      status: 400,
      error: 'That repository is private. Cherri can only import public repositories right now.',
    };
  }
  return { ok: true, defaultBranch: json.default_branch || 'main' };
}

type ZipDownloadResult =
  | { ok: true; buffer: Buffer }
  | { ok: false; status: number; error: string; kind?: string };

/**
 * Read a response body into a Buffer, streaming chunk-by-chunk and aborting the
 * moment the running total exceeds `maxBytes`. This enforces the tier cap BEFORE
 * allocating the whole body, so a missing/incorrect content-length can't be used
 * to force the server to buffer an unbounded archive into memory.
 */
async function readCappedBody(
  resp: globalThis.Response,
  maxBytes: number,
): Promise<Buffer | 'too_large'> {
  const reader = resp.body?.getReader();
  if (!reader) {
    // No readable stream — fall back to a buffered read with a post-guard.
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.length > maxBytes ? 'too_large' : buf;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return 'too_large';
      }
      chunks.push(Buffer.from(value));
    }
  }
  return Buffer.concat(chunks);
}

/** Download a repo archive (zip) from codeload, capped to the tier byte limit. */
async function downloadRepoZip(
  owner: string,
  repo: string,
  ref: string,
  refExplicit: boolean,
  maxBytes: number,
): Promise<ZipDownloadResult> {
  const base = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip`;
  const e = encodeURIComponent(ref);
  // For an explicit ref, try branch → tag → raw commit; otherwise the default branch.
  const candidates = refExplicit
    ? [`${base}/refs/heads/${e}`, `${base}/refs/tags/${e}`, `${base}/${e}`]
    : [`${base}/refs/heads/${e}`];

  for (const url of candidates) {
    let resp: globalThis.Response;
    try {
      resp = await fetch(url, {
        headers: { 'User-Agent': 'Cherri-Hosting' },
        signal: AbortSignal.timeout(60_000),
      });
    } catch {
      continue;
    }
    if (resp.status === 404) continue;
    if (!resp.ok) {
      return {
        ok: false,
        status: 502,
        error: `GitHub returned an error downloading the archive (${resp.status}).`,
      };
    }
    const declared = Number(resp.headers.get('content-length') || '0');
    if (declared && declared > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: `That repository's archive (${(declared / 1024 / 1024).toFixed(1)} MB) exceeds your plan's per-import limit. Upgrade to import larger repos.`,
        kind: 'upload_too_large',
      };
    }
    const body = await readCappedBody(resp, maxBytes);
    if (body === 'too_large') {
      return {
        ok: false,
        status: 413,
        error: "That repository's archive exceeds your plan's per-import limit. Upgrade to import larger repos.",
        kind: 'upload_too_large',
      };
    }
    return { ok: true, buffer: body };
  }
  return {
    ok: false,
    status: 404,
    error: refExplicit
      ? `Couldn't find branch, tag, or commit "${ref}" in that repository.`
      : "Couldn't download the repository archive from GitHub.",
  };
}

/**
 * Publish bytes that have already cleared the content scanner (CLEAN, or an
 * operator approval of a held SUSPICIOUS deploy). Throws on failure and does
 * not itself mark the deployment FAILED — callers decide whether that is a
 * hard failure or a review that stays open.
 */
export async function publishClearedDeployment(opts: {
  deploymentId: string;
  projectId: string;
  userId: string;
  projectName: string;
  pinFiles: DeployFile[] | null;
  singleFile: SingleFile | null;
  stageId?: string;
  /** Optional Pinata IPFS pinning add-on. Off unless the user toggles it. */
  ipfsAddon?: boolean;
}): Promise<{ cid: string }> {
  const { deploymentId, projectId, userId, projectName, pinFiles, singleFile, stageId } = opts;
  const ipfsAddon = Boolean(opts.ipfsAddon);

  let pinResult: { cid: string; size: number };
  let previewUrl = '';
  let cloudflareDeploymentId: string | null = null;
  let hostingTarget = 'CLOUDFLARE';
  let versionNumber = 1;
  let ipfsPinned = false;
  let ipfsAddonMessage: string | null = null;
  /** Entry file for directory pins — live links point here so the gateway
   *  renders the site instead of a folder listing. Null for single files. */
  let entryPath: string | null = null;
  if (pinFiles && pinFiles.length > 0) {
    // Universal white-screen fix: rewrite root-absolute asset paths to relative,
    // inject <base href="./">, and add a 404.html SPA fallback so the site
    // renders from a non-root gateway path (IPFS / Pi Browser). Pure, idempotent
    // and framework-agnostic — already-relative static sites pass through
    // functionally unchanged. Runs before backend injection so the config script
    // lands after the <base> tag.
    let filesToPin = hardenStaticBundle(pinFiles);

    // Phase 3 env-split wiring: when the project has a verified branded backend
    // URL AND the GO-LIVE envWiring capability is enabled, inject the Cherri
    // runtime config so the published front-end talks to its backend. Otherwise
    // this is a no-op and the bundle ships with no backend config (honest —
    // never injects a provider URL or a backend that isn't verified-active).
    const backendUrl = await resolveInjectableBackendUrlForProject(projectId);
    if (backendUrl) {
      filesToPin = injectCherriRuntimeConfig(filesToPin, backendUrl);
      logger.info('Injected Cherri runtime backend config into bundle', {
        deploymentId,
      });
    }

    // Never pin a site we already know will white-screen: confirm the entry
    // HTML's render-critical JS/CSS exist at their (rewritten) paths. Halting
    // here surfaces as a clear FAILED reason instead of a blank published page.
    const verification = verifyReferencedAssets(filesToPin);
    if (!verification.ok) {
      throw new WhiteScreenRiskError(
        `This build can't be published because index.html points to assets that aren't in the output: ${verification.missing.join(', ')}. That would render a blank page. Rebuild your project and try again.`,
        verification.missing,
      );
    }

    // The route-level quota gate ran against the pre-hardening size. Hardening
    // (the 404.html mirror) and backend-config injection add bytes, so re-check
    // the REAL final bundle against the user's quota before pinning — additions
    // must never slip a deploy over the limit.
    const finalBytes = filesToPin.reduce((acc, f) => acc + f.buffer.length, 0);
    const quotaUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!quotaUser) throw new Error('User not found.');
    if (quotaUser.storageUsed + BigInt(finalBytes) > quotaUser.storageLimit) {
      throw new Error('Storage quota exceeded. Upgrade to get more IPFS storage.');
    }

    if (filesToPin.some((f) => f.path === 'index.html')) {
      entryPath = 'index.html';
    }

    const last = await prisma.deployment.findFirst({
      where: { projectId, id: { not: deploymentId } },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    versionNumber = (last?.versionNumber ?? 0) + 1;

    // Seed the in-memory counter so this process assigns the DB version.
    const versions = new InMemoryVersionStore();
    for (let n = 1; n < versionNumber; n += 1) {
      versions.record({
        projectId,
        versionNumber: n,
        previewUrl: '',
        cloudflareDeploymentId: '',
        hostingTarget: 'CLOUDFLARE',
        cid: '',
        isCurrent: false,
        createdAt: new Date().toISOString(),
      });
    }
    const hosted = await new HybridHostingService({
      cloudflare: new CloudflareHostingProvider(),
      pinata: new PinataIpfsProvider(),
      versions,
    }).deploy(
      {
        projectId,
        projectName,
        files: filesToPin,
        deployId: deploymentId,
        slug: await hostingSlugForProject(projectId),
        customDomain: (await prisma.project.findUnique({ where: { id: projectId }, select: { customDomain: true } }))?.customDomain,
      },
      { ipfsAddon, deployId: deploymentId },
    );

    pinResult = { cid: hosted.cid, size: hosted.size };
    previewUrl = hosted.previewUrl;
    cloudflareDeploymentId = hosted.cloudflareDeploymentId;
    hostingTarget = hosted.hostingTarget;
    ipfsPinned = hosted.ipfsPinned;
    ipfsAddonMessage = hosted.ipfsAddonMessage;
  } else if (singleFile) {
    const last = await prisma.deployment.findFirst({
      where: { projectId, id: { not: deploymentId } },
      orderBy: { versionNumber: 'desc' },
      select: { versionNumber: true },
    });
    versionNumber = (last?.versionNumber ?? 0) + 1;
    const versions = new InMemoryVersionStore();
    for (let n = 1; n < versionNumber; n += 1) {
      versions.record({
        projectId,
        versionNumber: n,
        previewUrl: '',
        cloudflareDeploymentId: '',
        hostingTarget: 'CLOUDFLARE',
        cid: '',
        isCurrent: false,
        createdAt: new Date().toISOString(),
      });
    }
    const hosted = await new HybridHostingService({
      cloudflare: new CloudflareHostingProvider(),
      pinata: new PinataIpfsProvider(),
      versions,
    }).deploy(
      {
        projectId,
        projectName,
        deployId: deploymentId,
        slug: await hostingSlugForProject(projectId),
        customDomain: (await prisma.project.findUnique({ where: { id: projectId }, select: { customDomain: true } }))?.customDomain,
        files: [
          {
            path: singleFile.name,
            buffer: singleFile.buffer,
            mimeType: singleFile.mimeType,
          },
        ],
      },
      { ipfsAddon, deployId: deploymentId },
    );
    pinResult = { cid: hosted.cid, size: hosted.size };
    previewUrl = hosted.previewUrl;
    cloudflareDeploymentId = hosted.cloudflareDeploymentId;
    hostingTarget = hosted.hostingTarget;
    ipfsPinned = hosted.ipfsPinned;
    ipfsAddonMessage = hosted.ipfsAddonMessage;
  } else {
    throw new Error('No files to deploy.');
  }

  await completeStep(deploymentId, 'uploading', 'Upload finished.');
  await prisma.deployment.update({
    where: { id: deploymentId },
    data: { status: ipfsAddon ? 'PINNING' : 'UPLOADING' },
  });
  await startStep(deploymentId, 'publishing', 'Publishing the site.');

  const liveUrl = previewUrl;
  await prisma.deployment.updateMany({
    where: { projectId, isCurrent: true },
    data: { isCurrent: false },
  });
  await prisma.deploymentVersion.updateMany({
    where: { projectId, isCurrent: true },
    data: { isCurrent: false },
  });
  await prisma.deployment.update({
    where: { id: deploymentId },
    data: {
      cid: pinResult.cid,
      gateway: liveUrl,
      previewUrl,
      entryPath,
      size: BigInt(pinResult.size),
      failureReason: null,
      liveCheckStatus: 'UNCHECKED',
      liveCheckDetail: null,
      liveCheckAt: null,
      hostingTarget,
      versionNumber,
      cloudflareDeploymentId,
      isCurrent: true,
      ipfsPinned,
      ipfsAddonMessage,
    },
  });
  await prisma.deploymentVersion.create({
    data: {
      projectId,
      deploymentId,
      versionNumber,
      hostingTarget,
      previewUrl,
      cloudflareDeploymentId,
      cid: pinResult.cid,
      isCurrent: true,
    },
  });
  await promoteDeploymentToActive(projectId, deploymentId);
  await markDeploymentLive(deploymentId, 'Site published.');

  await prisma.user.update({
    where: { id: userId },
    data: { storageUsed: { increment: BigInt(pinResult.size) } },
  });

  if (stageId) deleteStage(stageId);
  logger.info('Deployment activated', {
    deploymentId,
    cid: pinResult.cid,
    previewUrl,
    hostingTarget,
    versionNumber,
  });

  // Point saved hostnames at the new CID. A DNS update failure is recorded
  // on the route and never fails the pin, and it never marks DNS verified.
  try {
    await syncProjectContentTarget(projectId, pinResult.cid);
    const slug = await hostingSlugForProject(projectId);
    if (slug !== projectId) await publishSlugRoute(projectId, slug);
    const routes = await prisma.domainRoute.findMany({
      where: { projectId },
      select: { hostname: true },
    });
    for (const route of routes) {
      await publishHostRoute(projectId, route.hostname, slug);
    }
  } catch (syncErr) {
    logger.error('Failed to refresh domain routing target', { projectId, error: syncErr });
  }

  // Post-pin honesty check: fetch the live URL and confirm it actually renders
  // (not a folder listing, not the public gateway's HTML block). A failure here
  // NEVER un-pins or fails the deployment — the content is on IPFS — it is
  // recorded truthfully so the client can show the real serving state.
  try {
    const check = await verifyLiveUrl(liveUrl, entryPath !== null);
    await prisma.deployment.update({
      where: { id: deploymentId },
      data: {
        liveCheckStatus: check.status,
        liveCheckDetail: check.detail,
        liveCheckAt: new Date(),
      },
    });
    logger.info('Live-link verification finished', {
      deploymentId,
      result: check.status,
    });
  } catch (checkErr) {
    logger.error('Live-link verification errored', { deploymentId, error: checkErr });
  }
  // Best-effort AUTO snapshot of the newly live deployment + project config.
  // Failure here never un-pins or fails the deploy.
  void createProjectBackup(projectId, 'AUTO').catch((backupErr: unknown) => {
    logger.warn('AUTO project snapshot skipped', {
      projectId,
      error: (backupErr as Error).message,
    });
  });
  return { cid: pinResult.cid };
}

// ─── Shared pin pipeline ───────────────────────────────────────────────────────

/**
 * Run the async IPFS pin for an already-created Deployment record, advancing its
 * status and persisting the real failure reason if Pinata rejects it. Used by
 * both the legacy one-shot deploy and the staged "deploy to IPFS" step.
 */
export async function executePin(opts: {
  deploymentId: string;
  projectId: string;
  userId: string;
  projectName: string;
  pinFiles: DeployFile[] | null;
  singleFile: SingleFile | null;
  /** When provided, the stage is removed once the pin succeeds. */
  stageId?: string;
  /** Optional Pinata IPFS pinning add-on. Off unless the user toggles it. */
  ipfsAddon?: boolean;
}): Promise<void> {
  const { deploymentId, projectId, userId, projectName, pinFiles, singleFile, stageId } =
    opts;
  const ipfsAddon = Boolean(opts.ipfsAddon);

  try {
    await startStep(deploymentId, 'validating', 'Checking attestation and site safety.');

    // ── T2.1: Attestation gate ─────────────────────────────────────────────────
    // Fetch the deployment row to check attestation. This must happen before
    // ANY pin attempt — the pin must never proceed on an unattested deploy.
    const deploymentForAttestation = await prisma.deployment.findUnique({
      where: { id: deploymentId },
      select: { id: true, attestationAcceptedAt: true, attestedTermsVersion: true },
    });
    if (!deploymentForAttestation) throw new Error('Deployment record not found.');
    requireAttestation(deploymentForAttestation);

    const priorBuild = getLatestBuildLogsForProject(userId, projectId);
    if (priorBuild?.logs) {
      await startStep(deploymentId, 'building', 'Recording the server-side build output.');
      const buildLines = priorBuild.logs.split('\n').map((message) => ({
        level: /error|err!/i.test(message) ? ('error' as const) : ('info' as const),
        message,
        step: 'building',
      }));
      await appendLogLines(deploymentId, buildLines);
      if (priorBuild.status === 'FAILED') {
        throw new Error(priorBuild.error || 'The server-side build failed.');
      }
      await completeStep(deploymentId, 'building', 'Build output recorded.');
    } else {
      await skipStep(
        deploymentId,
        'building',
        'No server-side build was needed for this upload.',
      );
    }

    await completeStep(deploymentId, 'validating', 'Attestation and safety checks passed.');

    await prisma.deployment.update({
      where: { id: deploymentId },
      data: { status: 'UPLOADING' },
    });
    await startStep(deploymentId, 'uploading', 'Uploading files for publishing.');

    // ── Pre-deploy phishing / malware scan (blocks high/critical) ────────────
    const filesToScan =
      pinFiles && pinFiles.length > 0 ? pinFiles : filesFromSingle(singleFile);
    if (filesToScan.length > 0) {
      const gated = await gatePreDeployScan({
        projectId,
        files: filesToScan,
        trigger: 'DEPLOY',
        deploymentId,
      });
      if (gated.blocked) {
        const reasons = gated.report.findings
          .filter((f) => f.severity === 'high' || f.severity === 'critical')
          .map((f) => `${f.ruleId} in ${f.file}: ${f.message}`)
          .join(' ');
        throw new Error(
          `Your deployment was blocked by the pre-deploy security scan. ${reasons} Review the Security panel on this project for the matched snippets and how to fix them.`,
        );
      }
    }

    // ── T2.2 / T2.3: Pre-publish content scan ────────────────────────────────
    // CLEAN → publish; SUSPICIOUS → hold for an operator; BLOCKED → refuse.
    // The scanner never runs on a lone non-text single file (unchanged).
    if (pinFiles && pinFiles.length > 0) {
      const scanResult = await scanContent(pinFiles);
      const gate = actionForScanVerdict(scanResult.verdict);
      if (gate === 'block') {
        const reasons = scanResult.findings.map((f) => f.description).join('; ');
        throw new Error(
          `Your deployment was blocked because it contains content that violates the Cherri Acceptable Use Policy. ` +
            `${reasons ? `Detected: ${reasons}. ` : ''}` +
            `Please review your site and remove any malicious, phishing, or wallet-drainer content before redeploying.`,
        );
      }
      if (gate === 'hold') {
        logger.warn('Deployment held for operator review (content scanner: SUSPICIOUS)', {
          deploymentId,
          findings: scanResult.findings,
        });
        await flagSuspiciousDeployment({
          deploymentId,
          projectId,
          projectName,
          ownerUserId: userId,
          // Prisma reloads the owner from the deployment row. These placeholders
          // are only used by the in-memory store in tests.
          ownerUsername: '',
          ownerPiUserId: '',
          verdict: scanResult.verdict,
          findings: scanResult.findings,
          pinFiles,
          singleFile,
          ipfsAddon,
        });
        // The review hold owns these bytes. Drop the stage so this upload
        // cannot be pinned again without another review.
        if (stageId) deleteStage(stageId);
        await appendLog(deploymentId, {
          level: 'info',
          step: 'validating',
          message: 'Content scan held this site for operator review. It has not been published.',
        });
        return;
      }
      await appendLog(deploymentId, {
        level: 'info',
        step: 'validating',
        message: 'Content scan finished clean.',
      });
    }

    await publishClearedDeployment({
      deploymentId,
      projectId,
      userId,
      projectName,
      pinFiles,
      singleFile,
      stageId,
      ipfsAddon,
    });
  } catch (err) {
    const failureReason = describePinError(err);
    logger.error('Deployment failed', { deploymentId, error: failureReason });
    // Release the pin claim so the user can retry the same staged upload.
    if (stageId) releaseStage(stageId);
    await prisma.deployment.update({
      where: { id: deploymentId },
      data: { status: 'FAILED', failureReason },
    });
    await failDeploymentTimeline(deploymentId, 'publishing', failureReason).catch(() => undefined);
  }
}

// ─── Routes ────────────────────────────────────────────────────────────────────

/**
 * POST /api/deployments — legacy one-shot deploy (upload + pin immediately).
 *
 * Accepts:
 *   - `files`     — multipart file field(s)
 *   - `projectId` — form field (required)
 *   - `filePaths` — JSON-encoded string[] of relative paths aligned to `files`
 *
 * A single `.zip` file is automatically extracted and deployed as a directory.
 * The staged flow (POST /stage → POST /:stageId/pin) is preferred for the main
 * deploy page; this remains for the dashboard quick-deploy.
 */
deploymentsRouter.post(
  '/',
  upload.array('files', 2000),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z.object({ projectId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'projectId is required' });
      return;
    }
    const { projectId } = parsed.data;

    const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
    if (!access) return;

    const multerFiles: Express.Multer.File[] = Array.isArray(req.files) ? req.files : [];
    if (multerFiles.length === 0) {
      res.status(400).json({ error: 'No files uploaded' });
      return;
    }

    const ipfsAddon = String(req.body.ipfsAddon ?? '') === 'true' || req.body.ipfsAddon === true;
    let oneShotAttestation: { attestationAcceptedAt: Date; attestedTermsVersion: string } | undefined;
    const oneShotAttestationPayload = (req.body as Record<string, unknown>)?.attestation;
    if (oneShotAttestationPayload) {
      try {
        validateAttestationPayload(
          typeof oneShotAttestationPayload === 'string'
            ? JSON.parse(oneShotAttestationPayload)
            : oneShotAttestationPayload,
        );
        oneShotAttestation = buildAttestationData();
      } catch (attErr) {
        res.status(400).json({ error: (attErr as Error).message });
        return;
      }
    }

    const clientFilePaths = parseFilePaths(req.body.filePaths);

    try {
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const rawUploadSize = multerFiles.reduce((acc, f) => acc + BigInt(f.size), 0n);
      if (!(await enforceProjectQuotaOrRespond(req, res, projectId, Number(rawUploadSize)))) {
        return;
      }
      if (rawUploadSize > BigInt(maxUploadBytesForTier(user.tier))) {
        res.status(413).json({
          error: `Upload size (${(Number(rawUploadSize) / 1024 / 1024).toFixed(1)} MB) exceeds your plan's per-upload limit. Upgrade to upload larger projects.`,
          kind: 'upload_too_large',
        });
        return;
      }
      if (user.storageUsed + rawUploadSize > user.storageLimit) {
        res.status(402).json({
          error: 'Storage quota exceeded. Upgrade to get more IPFS storage.',
          kind: 'storage_limit',
        });
        return;
      }

      const { files: pinFiles, single } = assembleUpload(multerFiles, clientFilePaths);
      if (pinFiles && pinFiles.length === 0) {
        res.status(400).json({
          error: 'The upload is empty or contains only ignored files (e.g. .env, keys, node_modules).',
        });
        return;
      }
      if (pinFiles) {
        const { type, entryPoint } = detectProjectType(pinFiles.map((f) => f.path));
        logger.info('Project type detected', { projectId, type, entryPoint, fileCount: pinFiles.length });
      }

      const oneShotFiles = pinFiles && pinFiles.length > 0 ? pinFiles : filesFromSingle(single);
      if (oneShotFiles.length > 0) {
        const gated = await gatePreDeployScan({
          projectId,
          files: oneShotFiles,
          trigger: 'UPLOAD',
        });
        if (gated.blocked) {
          res.status(422).json(blockedScanPayload(gated.report));
          return;
        }
      }

      const deployment = await createVersionedDeployment({
        projectId,
        size: rawUploadSize,
        sourceNote: 'Direct upload',
        hostingTarget: ipfsAddon ? 'CLOUDFLARE_IPFS' : 'CLOUDFLARE',
        attestationAcceptedAt: oneShotAttestation?.attestationAcceptedAt,
        attestedTermsVersion: oneShotAttestation?.attestedTermsVersion,
      });
      await initDeploymentTimeline(deployment.id);

      void executePin({
        deploymentId: deployment.id,
        projectId,
        userId: req.user!.id,
        projectName: project.name,
        pinFiles,
        singleFile: single,
        ipfsAddon,
      });

      res.status(202).json({ deployment: { id: deployment.id, status: 'PENDING' } });
    } catch (err) {
      if (err instanceof UploadTooLargeError) {
        res.status(413).json({ error: err.message, kind: 'upload_too_large' });
        return;
      }
      logger.error('Failed to create deployment record', { error: err });
      res.status(500).json({ error: 'Failed to create deployment' });
    }
  },
);

/**
 * POST /api/deployments/stage — upload + validate WITHOUT pinning.
 *
 * Reconstructs the upload, decides whether it is a deployable static site and
 * where its root is, scans for the Pi SDK, and stashes the deployable subset in
 * the staging store so the client can preview it in a sandboxed iframe before
 * committing. Returns a halt reason (not an error) when the project needs to be
 * built first or has no index.html — we never fake a build server-side.
 */
deploymentsRouter.post(
  '/stage',
  upload.array('files', 2000),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z.object({ projectId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'projectId is required' });
      return;
    }
    const { projectId } = parsed.data;

    const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
    if (!access) return;

    const multerFiles: Express.Multer.File[] = Array.isArray(req.files) ? req.files : [];
    if (multerFiles.length === 0) {
      res.status(400).json({ error: 'No files uploaded' });
      return;
    }

    const clientFilePaths = parseFilePaths(req.body.filePaths);

    try {
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const rawUploadSize = multerFiles.reduce((acc, f) => acc + BigInt(f.size), 0n);
      if (!(await enforceProjectQuotaOrRespond(req, res, projectId, Number(rawUploadSize)))) {
        return;
      }
      if (rawUploadSize > BigInt(maxUploadBytesForTier(user.tier))) {
        res.status(413).json({
          error: `Upload size (${(Number(rawUploadSize) / 1024 / 1024).toFixed(1)} MB) exceeds your plan's per-upload limit. Upgrade to upload larger projects.`,
          kind: 'upload_too_large',
        });
        return;
      }

      const { files, single } = assembleUpload(multerFiles, clientFilePaths);
      const allFiles: DeployFile[] =
        files ??
        (single
          ? [{ buffer: single.buffer, path: single.name, mimeType: single.mimeType }]
          : []);

      if (allFiles.length === 0) {
        res.status(400).json({ error: 'No deployable files found in the upload.' });
        return;
      }

      const ingestScan = await gatePreDeployScan({
        projectId,
        files: allFiles,
        trigger: 'UPLOAD',
      });
      if (ingestScan.blocked) {
        res.status(422).json(blockedScanPayload(ingestScan.report));
        return;
      }

      const resolution = resolveDeployable(allFiles);

      if (!resolution.deployable) {
        res.status(200).json({
          deployable: false,
          haltReason: resolution.haltReason,
          projectType: resolution.projectType,
          fileCount: allFiles.length,
          totalBytes: Number(rawUploadSize),
          fileTree: allFiles
            .slice(0, 50)
            .map((f) => ({ path: f.path, size: f.buffer.length })),
        });
        return;
      }

      const deployBytes = resolution.files.reduce((acc, f) => acc + f.buffer.length, 0);
      if (user.storageUsed + BigInt(deployBytes) > user.storageLimit) {
        res.status(402).json({
          error: 'Storage quota exceeded. Upgrade to get more IPFS storage.',
          kind: 'storage_limit',
        });
        return;
      }

      const gated = await gatePreDeployScan({
        projectId,
        files: resolution.files,
        trigger: 'UPLOAD',
      });
      if (gated.blocked) {
        res.status(422).json(blockedScanPayload(gated.report));
        return;
      }

      const sdk = scanPiSdk(resolution.files);
      const stage = createStage({
        userId: req.user!.id,
        projectId,
        projectName: project.name,
        rootPrefix: resolution.rootPrefix,
        entryPoint: resolution.entryPoint as string,
        files: resolution.files,
        totalBytes: deployBytes,
      });

      logger.info('Upload staged', {
        stageId: stage.id,
        projectId,
        projectType: resolution.projectType,
        rootPrefix: resolution.rootPrefix,
        entryPoint: resolution.entryPoint,
        fileCount: resolution.files.length,
      });

      res.status(200).json({
        deployable: true,
        stageId: stage.id,
        projectType: resolution.projectType,
        rootPrefix: resolution.rootPrefix,
        entryPoint: resolution.entryPoint,
        fileCount: resolution.files.length,
        totalBytes: deployBytes,
        fileTree: resolution.files
          .slice(0, 50)
          .map((f) => ({ path: f.path, size: f.buffer.length })),
        sdk,
        scan: gated.report,
        previewPath: `/preview/${stage.id}/`,
      });
    } catch (err) {
      if (err instanceof UploadTooLargeError) {
        res.status(413).json({ error: err.message, kind: 'upload_too_large' });
        return;
      }
      logger.error('Failed to stage upload', { error: err });
      res.status(500).json({ error: 'Failed to stage upload' });
    }
  },
);

/**
 * POST /api/deployments/build-stage — upload, and if the project needs building,
 * run a REAL server-side build, then stage the output for preview + pin.
 *
 * - Already-deployable static / pre-built upload → staged immediately
 *   (needsBuild:false), exactly like /stage.
 * - package.json with a `build` script → a sandboxed build job is queued
 *   (202 + jobId); the client polls GET /builds/:jobId for streamed logs and the
 *   resulting stage. We never fake the build — failures surface the real logs.
 * - Otherwise → honest halt (no build script and no static entry point).
 */
deploymentsRouter.post(
  '/build-stage',
  upload.array('files', 2000),
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z.object({ projectId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'projectId is required' });
      return;
    }
    const { projectId } = parsed.data;

    const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
    if (!access) return;

    const multerFiles: Express.Multer.File[] = Array.isArray(req.files) ? req.files : [];
    if (multerFiles.length === 0) {
      res.status(400).json({ error: 'No files uploaded' });
      return;
    }

    const clientFilePaths = parseFilePaths(req.body.filePaths);

    try {
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      const rawUploadSize = multerFiles.reduce((acc, f) => acc + BigInt(f.size), 0n);
      if (!(await enforceProjectQuotaOrRespond(req, res, projectId, Number(rawUploadSize)))) {
        return;
      }
      if (rawUploadSize > BigInt(maxUploadBytesForTier(user.tier))) {
        res.status(413).json({
          error: `Upload size (${(Number(rawUploadSize) / 1024 / 1024).toFixed(1)} MB) exceeds your plan's per-upload limit. Upgrade to upload larger projects.`,
          kind: 'upload_too_large',
        });
        return;
      }

      const { files, single } = assembleUpload(multerFiles, clientFilePaths);
      const allFiles: DeployFile[] =
        files ??
        (single
          ? [{ buffer: single.buffer, path: single.name, mimeType: single.mimeType }]
          : []);

      if (allFiles.length === 0) {
        res.status(400).json({ error: 'No deployable files found in the upload.' });
        return;
      }

      await respondBuildOrStage(res, {
        userId: req.user!.id,
        projectId,
        projectName: project.name,
        user,
        allFiles,
        rawUploadBytes: Number(rawUploadSize),
        acknowledgeWarnings: req.body.acknowledgeWarnings === 'true',
      });
    } catch (err) {
      if (err instanceof UploadTooLargeError) {
        res.status(413).json({ error: err.message, kind: 'upload_too_large' });
        return;
      }
      logger.error('Failed to process build-stage upload', { error: err });
      res.status(500).json({ error: 'Failed to process upload' });
    }
  },
);

/**
 * POST /api/deployments/backend-deploy — request a server-side backend (a
 * service + Postgres database) for a project that needs one.
 *
 * PAID TIERS ONLY — Free plans are front-end (IPFS) only. The paid-tier gate is
 * ENFORCED here server-side so a tampered client can't provision a backend.
 *
 * Phase 2 status: detection + gating are live. The actual provider provisioning
 * (create service + Postgres, enable scale-to-zero, deploy code, capture public
 * URL) is wired in once the operator's provider workspace can provision —
 * verified live on a disposable project with teardown. Until then this degrades
 * HONESTLY with a 503 instead of faking a backend that doesn't exist.
 */
deploymentsRouter.post(
  '/backend-deploy',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z.object({ projectId: z.string().min(1) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'projectId is required' });
      return;
    }
    const { projectId } = parsed.data;

    try {
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }

      // PAID TIERS ONLY. Reload from the DB (never trust the client) and reject
      // Free with a clear, honest upgrade prompt — the front-end stays on IPFS.
      if (user.tier === 'FREE') {
        res.status(402).json({
          error:
            'Deploying with a backend (server + database) requires a paid plan. Upgrade to add one — your front-end stays on IPFS either way.',
          kind: 'tier_required',
        });
        return;
      }

      // Paid full-stack tenants each get an isolated D1 database. Missing
      // Cloudflare credentials stub the metadata locally; we never share a DB
      // across projects and never claim a live D1 id that was not created.
      const { provisionTenantD1 } = await import('../services/hosting/tenantD1');
      await provisionTenantD1(projectId);

      // Honest integration availability: no provider token → unavailable, not faked.
      if (!isRailwayConfigured()) {
        res.status(503).json({
          error:
            'Backend deployments are temporarily unavailable. Your front-end can still deploy to IPFS.',
          kind: 'backend_unavailable',
        });
        return;
      }

      // Provisioning is gated behind the GO-LIVE master switch + its required
      // keys. When not live, provisionBackend returns BLOCKED and creates
      // nothing — we degrade honestly (front-end still deploys to IPFS) and
      // NEVER fake a backend. The real failure detail is recorded operator-side
      // on the BackendService row; the end user only ever gets honest, generic
      // messaging with no provider (Railway) leak.
      const result = await provisionBackend(projectId);
      switch (result.outcome) {
        case 'PROVISIONED':
        case 'EXISTS': {
          // Expose only a branded (non-provider) URL; the raw provider domain is
          // operator-only and is never leaked to the end user.
          const backendUrl = resolveCustomerBackendUrl(result.publicUrl);
          res.status(200).json({
            ok: true,
            status: 'active',
            backendUrl,
            ...(backendUrl
              ? {}
              : {
                  note: 'Your backend is active. A branded backend URL is being finalized.',
                }),
          });
          return;
        }
        case 'DEFERRED':
          // A provider outage (or a not-yet-verified deploy) left the backend in
          // a retryable PROVISIONING state. We NEVER report this as active — it is
          // honestly pending and the retry reconciler will finish it automatically.
          // No provider (Railway) identity is leaked.
          logger.info('Backend provisioning deferred (pending/retryable)', {
            projectId,
            reason: result.reason,
          });
          res.status(202).json({
            ok: false,
            status: 'pending',
            error:
              "Your backend is still being set up and will be ready shortly — we'll keep retrying automatically. Your front-end is already live on IPFS.",
            kind: 'backend_pending',
          });
          return;
        case 'CAP_REACHED':
          logger.warn('Backend provisioning blocked by live-DB cap', { projectId });
          res.status(503).json({
            error:
              'Backend capacity is temporarily full. Your front-end can still deploy to IPFS — please try the backend again shortly.',
            kind: 'backend_capacity',
          });
          return;
        case 'BLOCKED':
          logger.info('Backend provisioning not live (gated)', {
            projectId,
            reason: result.reason,
          });
          res.status(503).json({
            error:
              "Backend deployments aren't available yet — this is being finalized. Your front-end can still deploy to IPFS now.",
            kind: 'backend_unavailable',
          });
          return;
        case 'FAILED':
        default:
          logger.error('Backend provisioning failed', {
            projectId,
            reason: result.reason,
          });
          res.status(502).json({
            error:
              'We could not finish setting up your backend. Your front-end is still on IPFS — please try again.',
            kind: 'backend_provision_failed',
          });
          return;
      }
    } catch (err) {
      logger.error('Backend deploy request failed', { error: err });
      res.status(500).json({ error: 'Failed to process the backend deploy request.' });
    }
  },
);

/**
 * POST /api/deployments/import-github — import a PUBLIC GitHub repo by URL and
 * run it through the exact same stage-or-build pipeline as a file upload. No git
 * binary: the repo archive is fetched over HTTPS from codeload. Private repos are
 * gated honestly (they need a token we don't have) — never faked.
 */
deploymentsRouter.post(
  '/import-github',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const parsed = z
      .object({
        projectId: z.string().min(1),
        repoUrl: z.string().min(1),
        ref: z.string().trim().min(1).optional(),
        acknowledgeWarnings: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'projectId and repoUrl are required.' });
      return;
    }
    const { projectId, repoUrl, ref, acknowledgeWarnings } = parsed.data;

    const repoRef = parseGitHubRepo(repoUrl);
    if (!repoRef) {
      res.status(400).json({
        error: "That doesn't look like a GitHub repository URL. Use https://github.com/owner/repo.",
      });
      return;
    }

    try {
      const access = await assertProjectRole(req, res, projectId, 'DEPLOYER');
      if (!access) return;
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
      }
      if (!(await enforceProjectQuotaOrRespond(req, res, projectId, 0))) {
        return;
      }

      // 1) Resolve metadata (also honestly detects private / not-found repos).
      const explicitRef = ref ?? repoRef.ref;
      const meta = await fetchGitHubMeta(repoRef.owner, repoRef.repo);
      if (!meta.ok) {
        res.status(meta.status).json({ error: meta.error });
        return;
      }

      // 2) Download the archive, capped to the user's per-upload tier limit.
      const branch = explicitRef ?? meta.defaultBranch;
      const dl = await downloadRepoZip(
        repoRef.owner,
        repoRef.repo,
        branch,
        Boolean(explicitRef),
        maxUploadBytesForTier(user.tier),
      );
      if (!dl.ok) {
        res.status(dl.status).json({ error: dl.error, kind: dl.kind });
        return;
      }

      // 3) Extract with the same caps + ignore filter as a ZIP upload (the
      //    codeload archive nests everything under a single root which
      //    extractZipToFiles strips).
      let files: DeployFile[];
      try {
        files = extractZipToFiles(dl.buffer);
      } catch (err) {
        if (err instanceof UploadTooLargeError) {
          res.status(413).json({ error: err.message, kind: 'upload_too_large' });
          return;
        }
        throw err;
      }

      const rawUploadBytes = files.reduce((acc, f) => acc + f.buffer.length, 0);
      await respondBuildOrStage(res, {
        userId: req.user!.id,
        projectId,
        projectName: project.name,
        user,
        allFiles: files,
        rawUploadBytes,
        acknowledgeWarnings,
      });
    } catch (err) {
      logger.error('Failed to import GitHub repository', { error: err });
      res.status(500).json({ error: 'Failed to import the repository.' });
    }
  },
);

/**
 * GET /api/deployments/builds/:jobId — poll a build's status, streamed logs, and
 * (on success) the resulting stage for preview + pin.
 */
deploymentsRouter.get(
  '/builds/:jobId',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const jobId = getRouteParam(req.params.jobId);
    const job = getBuildJob(jobId, req.user!.id);
    if (!job) {
      res.status(404).json({ error: 'Build not found or expired.' });
      return;
    }
    res.json({
      status: job.status,
      packageManager: job.packageManager,
      logs: getBuildLogs(jobId, req.user!.id) ?? '',
      error: job.error,
      stage: job.stage,
      security: job.security,
    });
  },
);

// ─── Pi domain target + honest gateway verification (Feature C) ────────────────

type GatewayCheck = {
  /** True only when the gateway actually returned the content. */
  served: boolean;
  /**
   * True when the check is inconclusive (rate-limited / unreachable) rather than
   * a definitive "not served". The site may well be live — we just couldn't
   * confirm it this moment. Kept distinct so the UI never says "not live" when
   * it actually means "couldn't verify".
   */
  indeterminate: boolean;
  status: number | null;
  reason?: string;
};

/** Map a non-success HTTP status to an honest served:false result. */
function classifyGatewayStatus(status: number): GatewayCheck {
  if (status === 429) {
    return {
      served: false,
      indeterminate: true,
      status,
      reason:
        'The public IPFS gateway is rate-limiting verification right now — your site may already be live. Try again in a moment.',
    };
  }
  return { served: false, indeterminate: false, status, reason: `Gateway returned HTTP ${status}.` };
}

/**
 * REAL check that the public IPFS gateway actually serves the deployment's CID.
 * Tries a cheap HEAD first (following redirects — the public gateway 301s to a
 * subdomain), then a 1-byte ranged GET for gateways that reject HEAD. Never
 * fabricates a "connected" result: a non-2xx is reported truthfully, and a
 * rate-limit / network failure is flagged indeterminate (not "down").
 */
async function verifyGatewayServesCid(gatewayUrl: string): Promise<GatewayCheck> {
  try {
    const head = await fetch(gatewayUrl, {
      method: 'HEAD',
      redirect: 'follow',
      headers: { 'User-Agent': 'Cherri-Hosting' },
      signal: AbortSignal.timeout(15_000),
    });
    if (head.ok) return { served: true, indeterminate: false, status: head.status };
    // HEAD is often blocked/unsupported (or rate-limited) — retry with a GET
    // unless the status is already a definitive answer.
    if (![403, 405, 429, 501].includes(head.status)) {
      return classifyGatewayStatus(head.status);
    }
  } catch {
    // network/timeout on HEAD — try a GET before giving up.
  }

  try {
    const get = await fetch(gatewayUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'Cherri-Hosting', Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(20_000),
    });
    // Don't drain the body — we only need the status line.
    await get.body?.cancel().catch(() => undefined);
    if (get.ok || get.status === 206) return { served: true, indeterminate: false, status: get.status };
    return classifyGatewayStatus(get.status);
  } catch {
    return {
      served: false,
      indeterminate: true,
      status: null,
      reason:
        'Could not reach the IPFS gateway to verify — it may still be propagating. Try again shortly.',
    };
  }
}

// ─── Live-URL rendering check ─────────────────────────────────────────────────

type LiveCheckOutcome = {
  status: 'VERIFIED' | 'INDETERMINATE' | 'FAILED';
  detail: string | null;
};

/** Read at most `maxBytes` of a response body as UTF-8, then cancel the rest. */
async function readBodySnippet(res: globalThis.Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * REAL "does the live link render?" check — a body-sniffing GET, stricter than
 * verifyGatewayServesCid (which only proves the gateway answers). Detects the
 * two ways a technically-reachable link still fails the user:
 *   - the gateway returned a directory listing instead of the site, or
 *   - Pinata's public gateway refused to serve HTML (its ERR_ID:00023 block).
 * 3-state and honest: VERIFIED only when the body looks like the actual site;
 * rate limits / network failures are INDETERMINATE (unknown ≠ down).
 */
async function verifyLiveUrl(liveUrl: string, expectHtml: boolean): Promise<LiveCheckOutcome> {
  let res: globalThis.Response | null = null;
  // One retry on pure network failure (cold gateway cache is common right after a pin).
  for (let attempt = 0; attempt < 2 && !res; attempt++) {
    try {
      res = await fetch(liveUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: { 'User-Agent': 'Cherri-Hosting', Accept: 'text/html,*/*' },
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      if (attempt === 1) {
        return {
          status: 'INDETERMINATE',
          detail:
            'Could not reach the gateway to verify your link — the content may still be propagating. Check again in a minute.',
        };
      }
    }
  }
  if (!res) {
    return { status: 'INDETERMINATE', detail: 'Could not reach the gateway to verify your link.' };
  }

  if (res.status === 429) {
    await res.body?.cancel().catch(() => undefined);
    return {
      status: 'INDETERMINATE',
      detail:
        'The gateway is rate-limiting checks right now — your site may already be live. Check again in a moment.',
    };
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const isTextual =
    contentType === '' || /text|html|json|xml/.test(contentType);
  const snippet = isTextual ? (await readBodySnippet(res, 65_536)).toLowerCase() : '';
  if (!isTextual) await res.body?.cancel().catch(() => undefined);

  // Pinata public-gateway HTML block (ERR_ID:00023) — definitive, not transient.
  if (
    (snippet.includes('err_id') && snippet.includes('00023')) ||
    snippet.includes('cannot be served through the pinata public gateway') ||
    // Pinata-specific block page phrasing only — a user site that merely
    // contains the words "content blocked" must not be marked FAILED.
    (snippet.includes('content blocked') && snippet.includes('pinata'))
  ) {
    return {
      status: 'FAILED',
      detail:
        'The public IPFS gateway refuses to serve website HTML (its ERR_ID:00023 restriction). Your content is safely pinned — a dedicated gateway is needed for the link to open as a website.',
    };
  }

  // Directory listing instead of the site.
  if (snippet.includes('index of /ipfs') || snippet.includes('<title>index of')) {
    return {
      status: 'FAILED',
      detail:
        'The gateway returned a folder listing instead of your site. The live link should point at your index.html — redeploy to fix this.',
    };
  }

  if (!res.ok) {
    if (res.status >= 500) {
      return {
        status: 'INDETERMINATE',
        detail: `The gateway had a problem (HTTP ${res.status}) — your site may still be propagating. Check again shortly.`,
      };
    }
    return { status: 'FAILED', detail: `The gateway returned HTTP ${res.status} for your live link.` };
  }

  if (expectHtml) {
    const looksLikeHtml =
      contentType.includes('html') || snippet.includes('<html') || snippet.includes('<!doctype');
    if (!looksLikeHtml) {
      return {
        status: 'FAILED',
        detail: "The gateway responded, but not with your site's HTML page.",
      };
    }
  }

  return { status: 'VERIFIED', detail: null };
}

/**
 * POST /api/deployments/:deploymentId/verify-live — re-run the honest live-link
 * check (e.g. after propagation or after the operator configures a dedicated
 * gateway) and persist the result. Never fabricates VERIFIED.
 */
deploymentsRouter.post(
  '/:deploymentId/verify-live',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const deploymentId = getRouteParam(req.params.deploymentId);
    try {
      const deployment = await prisma.deployment.findFirst({
        where: { id: deploymentId },
      });
      if (!deployment) {
        res.status(404).json({ error: 'Deployment not found' });
        return;
      }
      const access = await assertProjectRole(req, res, deployment.projectId, 'DEPLOYER');
      if (!access) return;
      if (deployment.status !== 'ACTIVE') {
        res.status(409).json({ error: 'This deployment has no live content to verify yet.' });
        return;
      }

      const liveUrl =
        deployment.previewUrl ||
        deployment.gateway ||
        (deployment.cid ? liveUrlForCid(deployment.cid, deployment.entryPath) : '');
      if (!liveUrl) {
        res.status(409).json({ error: 'This deployment has no live content to verify yet.' });
        return;
      }
      const check = await verifyLiveUrl(liveUrl, deployment.entryPath !== null);
      const updated = await prisma.deployment.update({
        where: { id: deployment.id },
        data: {
          liveCheckStatus: check.status,
          liveCheckDetail: check.detail,
          liveCheckAt: new Date(),
        },
      });
      res.json({ deployment: presentOwnerDeployment(withLiveUrl(updated)) });
    } catch (err) {
      logger.error('Live-link re-check failed', { deploymentId, error: err });
      res.status(500).json({ error: 'Failed to verify the live link.' });
    }
  },
);

/**
 * GET /api/deployments/:deploymentId/domain-target — return the EXACT values a
 * user points their .pi domain at (the gateway URL and the DNSLink TXT value
 * `dnslink=/ipfs/<cid>`), plus a REAL check that the gateway serves the CID.
 *
 * Honesty boundary: we can verify our gateway serves the content; we CANNOT
 * verify that a .pi name resolves to it (Pi Network controls .pi resolution and
 * exposes no public API), so the response never claims the domain is connected.
 */
deploymentsRouter.get(
  '/:deploymentId/domain-target',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const deploymentId = getRouteParam(req.params.deploymentId);
    try {
      const deployment = await prisma.deployment.findFirst({
        where: { id: deploymentId },
      });
      if (!deployment) {
        res.status(404).json({ error: 'Deployment not found' });
        return;
      }
      const access = await assertProjectRole(req, res, deployment.projectId, 'VIEWER');
      if (!access) return;
      if (!deployment.cid) {
        res.status(409).json({
          error: 'This deployment has no IPFS content yet. Deploy it to IPFS first.',
        });
        return;
      }

      const cid = deployment.cid;
      // Derived at read time: dedicated gateway when configured, entry file included.
      const gatewayUrl = liveUrlForCid(cid, deployment.entryPath);
      const check = await verifyGatewayServesCid(gatewayUrl);

      res.json({
        cid,
        gatewayUrl,
        ipfsPath: `/ipfs/${cid}`,
        // Standard DNSLink TXT value for pointing a domain at IPFS content.
        dnslink: `dnslink=/ipfs/${cid}`,
        served: check.served,
        indeterminate: check.indeterminate,
        gatewayStatus: check.status,
        reason: check.reason,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('Failed to build domain target', { error: err });
      res.status(500).json({ error: 'Failed to verify the deployment.' });
    }
  },
);

// ─── "Configure for Pi" stage helpers ──────────────────────────────────────────
// Both helpers mutate a STAGED (not-yet-pinned) upload in place, then return the
// refreshed verification facts so the client can re-flip its checklist. They are
// strictly pre-pin conveniences: the pin path (harden → verify → quota → pin)
// is untouched and re-checks everything as usual.

const VALIDATION_KEY_FORMAT_MESSAGE =
  "That doesn't look like a Pi validation key. It should be one long unbroken string of letters and numbers (no spaces or line breaks) — copy the whole key from Pi's developer portal and paste it exactly.";


/**
 * POST /api/deployments/stages/:stageId/pi-sdk — inject the Pi SDK script tag
 * + Pi.init() into the staged site's entry HTML <head>. Detect-before-inject:
 * if the site already loads the SDK or calls Pi.init anywhere, nothing is
 * injected (never double-inject / double-init). Pi.init is written with
 * version 2.0 and no sandbox flag so Pi Browser can detect the environment.
 */
deploymentsRouter.post(
  '/stages/:stageId/pi-sdk',
  (req: AuthenticatedRequest, res: Response): void => {
    const stageId = getRouteParam(req.params.stageId);
    const env = normalizePiEnv((req.body as { env?: unknown } | undefined)?.env);
    const sandbox = env !== 'mainnet';

    let alreadyPresent = false;
    let entryMissing = false;

    const result = mutateStage(stageId, req.user!.id, (stage) => {
      const scan = scanPiSdk(stage.files);
      if (scan.scriptDetected || scan.initDetected) {
        alreadyPresent = true;
        return;
      }
      const idx = stage.files.findIndex((f) => f.path === stage.entryPoint);
      if (idx === -1) {
        entryMissing = true;
        return;
      }
      const html = stage.files[idx].buffer.toString('utf8');
      stage.files[idx] = {
        ...stage.files[idx],
        buffer: Buffer.from(injectPiSdkIntoHtml(html, sandbox), 'utf8'),
      };
    });

    if (!result.ok) {
      if (result.reason === 'pinning') {
        res.status(409).json({ error: 'This upload is already being deployed — the SDK can’t be added now.' });
      } else {
        res.status(404).json({ error: 'Staged upload not found or expired. Please upload again.' });
      }
      return;
    }
    if (entryMissing) {
      res.status(409).json({
        error: 'Could not find the site’s entry HTML file in this upload. Please upload again.',
      });
      return;
    }

    if (!alreadyPresent) {
      logger.info('Pi SDK injected into stage', { stageId, env, sandbox });
    }
    res.json({
      alreadyPresent,
      injected: !alreadyPresent,
      env,
      sandbox,
      sdk: scanPiSdk(result.stage.files),
      fileCount: result.stage.files.length,
      totalBytes: result.stage.totalBytes,
    });
  },
);


/**
 * POST /api/deployments/:stageId/pin — pin a previously staged upload to IPFS.
 */
deploymentsRouter.post(
  '/:stageId/pin',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const stageId = getRouteParam(req.params.stageId);

    // Atomically claim the stage so concurrent/double-clicked pins can't create
    // multiple deployments from the same upload (double-pin + quota bypass).
    const claim = claimStage(stageId, req.user!.id);
    if (!claim.ok) {
      if (claim.reason === 'pinning') {
        res.status(409).json({ error: 'This upload is already being deployed.' });
      } else {
        res.status(404).json({ error: 'Staged upload not found or expired. Please upload again.' });
      }
      return;
    }
    const stage = claim.stage;

    const ipfsAddon =
      Boolean((req.body as Record<string, unknown> | undefined)?.ipfsAddon);

    try {
      const access = await assertProjectRole(req, res, stage.projectId, 'DEPLOYER');
      if (!access) {
        releaseStage(stage.id);
        return;
      }
      const project = await prisma.project.findFirst({
        where: { id: stage.projectId },
      });
      if (!project) {
        releaseStage(stage.id);
        res.status(404).json({ error: 'Project not found' });
        return;
      }

      const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
      if (!user) {
        releaseStage(stage.id);
        res.status(404).json({ error: 'User not found' });
        return;
      }

      if (!(await enforceProjectQuotaOrRespond(req, res, stage.projectId, stage.totalBytes))) {
        releaseStage(stage.id);
        return;
      }

      const size = BigInt(stage.totalBytes);
      if (user.storageUsed + size > user.storageLimit) {
        releaseStage(stage.id);
        res.status(402).json({
          error: 'Storage quota exceeded. Upgrade to get more IPFS storage.',
          kind: 'storage_limit',
        });
        return;
      }

      const { checkProjectSpendCap } = await import('../services/billing/usageMetering');
      const capCheck = await checkProjectSpendCap(project.id);
      if (!capCheck.allowed) {
        releaseStage(stage.id);
        res.status(402).json({
          error:
            capCheck.reason ??
            'This project reached its hard spend cap. Add credits or raise the cap to continue.',
          kind: 'spend_cap',
        });
        return;
      }

      // ── Attestation gate (pre-deployment-create) ──────────────────────────
      // Accept attestation payload from the pin request body. When the client
      // sends { attestation: { agreed: true, termsVersion: '1.0.0' } } we stamp
      // the deployment at creation so executePin's gate passes. This mirrors
      // what the UI does (the checkbox is in the deploy dialog before the pin).
      let attestationData: { attestationAcceptedAt: Date; attestedTermsVersion: string } | undefined;
      const attestationPayload = (req.body as Record<string, unknown>)?.attestation;
      if (attestationPayload) {
        try {
          const validated = validateAttestationPayload(attestationPayload);
          attestationData = buildAttestationData();
          logger.info('Attestation accepted at pin time', { userId: req.user!.id, termsVersion: validated.termsVersion });
        } catch (attErr) {
          releaseStage(stage.id);
          res.status(400).json({ error: (attErr as Error).message });
          return;
        }
      }

      await prisma.project.update({
        where: { id: stage.projectId },
        data: { ipfsAddonEnabled: ipfsAddon },
      });

      if (stage.files.length > 0) {
        const gated = await gatePreDeployScan({
          projectId: stage.projectId,
          files: stage.files,
          trigger: 'DEPLOY',
        });
        if (gated.blocked) {
          releaseStage(stage.id);
          res.status(422).json(blockedScanPayload(gated.report));
          return;
        }
      }

      const deployment = await createVersionedDeployment({
        projectId: stage.projectId,
        size,
        sourceNote: 'Staged publish',
        hostingTarget: ipfsAddon ? 'CLOUDFLARE_IPFS' : 'CLOUDFLARE',
        attestationAcceptedAt: attestationData?.attestationAcceptedAt,
        attestedTermsVersion: attestationData?.attestedTermsVersion,
      });
      await initDeploymentTimeline(deployment.id);

      // executePin owns the stage lifecycle from here: delete on success,
      // release on failure (so a retry can re-claim and re-pin).
      void executePin({
        deploymentId: deployment.id,
        projectId: stage.projectId,
        userId: req.user!.id,
        projectName: stage.projectName,
        pinFiles: stage.files,
        singleFile: null,
        stageId: stage.id,
        ipfsAddon,
      });

      res.status(202).json({ deployment: { id: deployment.id, status: 'PENDING' } });
    } catch (err) {
      releaseStage(stage.id);
      logger.error('Failed to pin staged upload', { error: err });
      res.status(500).json({ error: 'Failed to start deployment' });
    }
  },
);

/**
 * GET /api/deployments/:id/logs — structured timeline + log lines.
 * Query: level=info|warn|error, q=keyword, cursor=<seq>, limit=<n>
 */
deploymentsRouter.get(
  '/:id/logs',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const payload = await getDeploymentLogs(
        getRouteParam(req.params.id),
        req.user!.id,
        req.query,
      );
      res.json(payload);
    } catch (err) {
      if (err instanceof DeploymentLogError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to get deployment logs', { error: err });
      res.status(500).json({ error: 'Failed to load deployment logs.' });
    }
  },
);

/**
 * POST /api/deployments/:id/rollback — make a prior successful version current.
 * DEPLOYER+.
 */
deploymentsRouter.post(
  '/:id/rollback',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const target = await prisma.deployment.findFirst({
        where: { id: getRouteParam(req.params.id) },
      });
      if (!target) {
        res.status(404).json({ error: 'Deployment not found' });
        return;
      }
      const access = await assertProjectRole(req, res, target.projectId, 'DEPLOYER');
      if (!access) return;
      const result = await rollbackDeployment({
        projectId: target.projectId,
        deploymentId: target.id,
        userId: req.user!.id,
      });
      res.json({
        deployment: result.activeDeployment,
        message: `Rolled back to v${target.versionNumber || target.version}.`,
      });
    } catch (err) {
      if (err instanceof DeploymentVersionError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to roll back deployment', { error: err });
      res.status(500).json({ error: 'Failed to roll back deployment' });
    }
  },
);

/**
 * GET /api/deployments/:id/logs/download — plain-text .log attachment.
 */
deploymentsRouter.get(
  '/:id/logs/download',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const file = await formatDeploymentLogFile(
        getRouteParam(req.params.id),
        req.user!.id,
      );
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.send(file.body);
    } catch (err) {
      if (err instanceof DeploymentLogError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to download deployment logs', { error: err });
      res.status(500).json({ error: 'Failed to download deployment logs.' });
    }
  },
);

/**
 * GET /api/deployments/:id/logs/stream — SSE of new log lines after `cursor`.
 * Clients that cannot set EventSource headers should poll GET /logs?cursor=.
 */
deploymentsRouter.get(
  '/:id/logs/stream',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    const deploymentId = getRouteParam(req.params.id);
    try {
      await getDeploymentLogs(deploymentId, req.user!.id, { cursor: 0, limit: 1 });
    } catch (err) {
      if (err instanceof DeploymentLogError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: 'Failed to stream deployment logs.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let cursor = Number.parseInt(String(req.query.cursor ?? '0'), 10) || 0;
    let closed = false;
    req.on('close', () => {
      closed = true;
    });

    const tick = async () => {
      if (closed) return;
      try {
        const payload = await getDeploymentLogs(deploymentId, req.user!.id, {
          cursor,
          level: req.query.level,
          q: req.query.q,
        });
        if (payload.lines.length > 0) {
          cursor = payload.nextCursor ?? cursor;
          res.write(`event: logs\ndata: ${JSON.stringify(payload)}\n\n`);
        } else {
          res.write(`event: ping\ndata: ${JSON.stringify({ cursor, status: payload.status })}\n\n`);
        }
        if (['ACTIVE', 'FAILED', 'SUPERSEDED'].includes(payload.status) && payload.lines.length === 0) {
          res.write(`event: done\ndata: ${JSON.stringify({ status: payload.status })}\n\n`);
          res.end();
          return;
        }
      } catch {
        res.write(`event: error\ndata: ${JSON.stringify({ error: 'Log stream interrupted.' })}\n\n`);
        res.end();
        return;
      }
      if (!closed) setTimeout(() => void tick(), 1000);
    };

    void tick();
  },
);

/**
 * GET /api/deployments/:id — get deployment status (includes failureReason).
 */
deploymentsRouter.get('/:id', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const deployment = await prisma.deployment.findFirst({
      where: { id: getRouteParam(req.params.id) },
      include: { project: { select: { id: true, name: true } } },
    });
    if (!deployment) {
      res.status(404).json({ error: 'Deployment not found' });
      return;
    }
    const access = await assertProjectRole(req, res, deployment.projectId, 'VIEWER');
    if (!access) return;
    // Live URL is derived at read time (dedicated gateway when configured).
    res.json({ deployment: presentOwnerDeployment(withLiveUrl(deployment)) });
  } catch (err) {
    logger.error('Failed to get deployment', { error: err });
    res.status(500).json({ error: 'Failed to get deployment' });
  }
});

/**
 * GET /api/deployments/project/:projectId — list project deployments.
 */
deploymentsRouter.get(
  '/project/:projectId',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const projectId = getRouteParam(req.params.projectId);
      const access = await assertProjectRole(req, res, projectId, 'VIEWER');
      if (!access) return;
      const project = await prisma.project.findFirst({
        where: { id: projectId },
      });
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      const deployments = await prisma.deployment.findMany({
        where: { projectId: getRouteParam(req.params.projectId) },
        orderBy: { createdAt: 'desc' },
      });
      res.json({
        deployments: deployments.map((d) => presentOwnerDeployment(withLiveUrl(d))),
        role: access.role,
      });
    } catch (err) {
      logger.error('Failed to list deployments', { error: err });
      res.status(500).json({ error: 'Failed to list deployments' });
    }
  },
);
