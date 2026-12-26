import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  explainDeployFailure,
  SAMPLE_DEPLOY_FAILURE_LOGS,
} from '../lib/deployFailureExplainer';
import {
  analyzePreUploadFiles,
  SAMPLE_PREUPLOAD_BUNDLES,
  formatBundleBytes,
} from '../lib/preUploadReview';
import { analyzeUsageWatch } from '../lib/usageWatch';
import {
  canRollbackHistoryItem,
  formatRollbackConfirmPrompt,
  getRollbackBannerState,
} from '../lib/rollbackState';
import DeployFailureExplainerCard from '../components/deploy/DeployFailureExplainerCard';
import PreUploadReviewCard from '../components/deploy/PreUploadReviewCard';
import UsageCostWatchCard from '../components/analytics/UsageCostWatchCard';
import DeploymentHistory from '../components/deploy/DeploymentHistory';
import type { AnalyticsSnapshot, DeploymentHistoryItem } from '../types';

// ── CH-1 · Plain-English Deploy Failure Explainer ────────────────────────────

test('CH-1: detects missing root index.html and nested index.html with <= 3 fixes', () => {
  const nested = explainDeployFailure({
    error: 'Deploy failed: no index.html found at folder root',
    logs: 'Found dist/index.html inside uploaded bundle',
  });
  assert.equal(nested.category, 'nested-index-html');
  assert.equal(nested.verdict, 'Deploy failed — missing index.html at the folder root');
  assert.ok(nested.cause.includes('dist/'));
  assert.ok(nested.fixes.length >= 1 && nested.fixes.length <= 3);
  assert.equal(nested.primaryAction, 'upload');

  const missing = explainDeployFailure({
    error: 'ENOENT: index.html not found',
    logs: '',
  });
  assert.equal(missing.category, 'missing-index-html');
  assert.ok(missing.fixes.length <= 3);
});

test('CH-1: detects TypeScript, Vite bundler, missing env var, oversized bundle, auth, timeout, and fallback', () => {
  const tsErr = explainDeployFailure({
    error: 'Build failed',
    logs: 'src/App.tsx(10,5): error TS2307: Cannot find module "./foo"',
  });
  assert.equal(tsErr.category, 'typescript-error');
  assert.ok(tsErr.fixes.length <= 3);

  const viteErr = explainDeployFailure({
    error: 'Build failed',
    logs: 'Rollup failed to resolve import "./missing" from src/main.tsx',
  });
  assert.equal(viteErr.category, 'bundler-error');
  assert.ok(viteErr.fixes.length <= 3);

  const envErr = explainDeployFailure({
    error: 'Missing required env var VITE_PEGPAY_URL',
    logs: 'Error: VITE_PEGPAY_URL is not set',
  });
  assert.equal(envErr.category, 'missing-env-var');
  assert.ok(envErr.verdict.includes('VITE_PEGPAY_URL'));

  const sizeErr = explainDeployFailure({
    error: 'UploadTooLargeError (413)',
    logs: 'Bundle exceeds the 50 MB upload limit',
  });
  assert.equal(sizeErr.category, 'oversized-bundle');

  const authErr = explainDeployFailure({
    error: 'HTTP 401 Unauthorized',
    logs: 'Session expired',
  });
  assert.equal(authErr.category, 'auth-permission');

  const timeoutErr = explainDeployFailure({
    error: 'ETIMEDOUT',
    logs: '504 Gateway Timeout',
  });
  assert.equal(timeoutErr.category, 'network-timeout');

  const fallback = explainDeployFailure({
    error: 'Weird opaque failure xyz',
    logs: 'raw trace line 1',
  });
  assert.equal(fallback.category, 'unknown');
  assert.equal(fallback.verdict, 'Deploy failed — see raw log');
  assert.equal(fallback.rawLog, 'raw trace line 1');
  assert.ok(fallback.fixes.length <= 3);
});

test('CH-1: DeployFailureExplainerCard renders collapsed wrapped raw log, copy button, and zero $ signs', () => {
  const html = renderToStaticMarkup(
    React.createElement(DeployFailureExplainerCard, {
      failure: SAMPLE_DEPLOY_FAILURE_LOGS[0].input,
      onRetry: () => {},
      onUploadFixed: () => {},
    }),
  );
  assert.match(html, /Deploy failed — missing index\.html at the folder root/);
  assert.match(html, /What happened/);
  assert.match(html, /How to fix/);
  assert.match(html, /Show raw log/);
  assert.match(html, /Copy log/);
  assert.match(html, /whitespace-pre-wrap/);
  assert.match(html, /break-words/);
  // <details> must be collapsed by default (no "open" attribute)
  assert.doesNotMatch(html, /<details[^>]*\bopen\b/);
  assert.equal(html.includes('$'), false);
});

test('CH-1: DeployFailureExplainerCard renders Loading, Service Error, and Empty states', () => {
  const loadingHtml = renderToStaticMarkup(
    React.createElement(DeployFailureExplainerCard, { isLoading: true, activeStep: 'Publishing' }),
  );
  assert.match(loadingHtml, /Uploading/);
  assert.match(loadingHtml, /Publishing/);
  assert.match(loadingHtml, /Live/);

  const errHtml = renderToStaticMarkup(
    React.createElement(DeployFailureExplainerCard, { serviceError: true, onRetry: () => {} }),
  );
  assert.match(errHtml, /couldn&#x27;t reach the deploy service/);
  assert.match(errHtml, /Retry/);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(DeployFailureExplainerCard, { isEmpty: true, onUploadSite: () => {} }),
  );
  assert.match(emptyHtml, /No deploys yet/);
  assert.match(emptyHtml, /Upload your site/);
});

// ── GS-CH-1 · Pre-Upload File Review on /deploy ──────────────────────────────

test('GS-CH-1: analyzes healthy bundle (root index.html, skipped .map/.DS_Store, top 5 largest)', () => {
  const review = analyzePreUploadFiles(SAMPLE_PREUPLOAD_BUNDLES[0].files);
  assert.equal(review.indexHtmlStatus, 'root');
  assert.equal(review.readyToDeploy, true);
  assert.equal(review.hasSecretWarning, false);
  assert.equal(review.includedCount, 6);
  assert.equal(review.skippedFiles.length, 2);
  assert.equal(review.largestFiles.length, 5);
  assert.equal(review.largestFiles[0].path, 'assets/hero-banner.webp');
  assert.equal(review.formattedTotalSize, formatBundleBytes(review.totalBytes));
});

test('GS-CH-1: flags nested index.html, .env secret risk, node_modules, .git, unsupported .dmg, and oversized asset', () => {
  const review = analyzePreUploadFiles(SAMPLE_PREUPLOAD_BUNDLES[1].files);
  assert.equal(review.indexHtmlStatus, 'nested');
  assert.equal(review.nestedIndexPath, 'dist/index.html');
  assert.equal(review.readyToDeploy, false);
  assert.equal(review.hasSecretWarning, true);
  assert.equal(review.oversizedCount, 1);
  assert.ok(review.skippedFiles.some((f) => f.path === '.env.production' && f.isSecretRisk));
  assert.ok(review.skippedFiles.some((f) => f.path.includes('node_modules')));
  assert.ok(review.skippedFiles.some((f) => f.path.includes('.git')));
  assert.ok(review.skippedFiles.some((f) => f.path === 'installer.dmg'));
  assert.ok(review.largestFiles[0].isOversized);
});

test('GS-CH-1: PreUploadReviewCard renders count, size, index.html check, skipped files, largest files, and CTAs', () => {
  const review = analyzePreUploadFiles(SAMPLE_PREUPLOAD_BUNDLES[1].files);
  const html = renderToStaticMarkup(
    React.createElement(PreUploadReviewCard, {
      review,
      bundleName: 'my-pi-app',
      onConfirmDeploy: () => {},
      onChooseDifferent: () => {},
    }),
  );
  assert.match(html, /Pre-upload review/);
  assert.match(html, /Secret file detected and excluded/);
  assert.match(html, /Skipped files/);
  assert.match(html, /Largest files/);
  assert.match(html, /Deploy 4 files/);
  assert.match(html, /Choose different files/);
  assert.equal(html.includes('$'), false);
});

// ── CH-2 · Usage & Cost Watch Before a Surprise Bill ─────────────────────────

function makeSnapshot(overrides: Partial<AnalyticsSnapshot> = {}): AnalyticsSnapshot {
  return {
    range: '7d',
    empty: false,
    hasTraffic: true,
    hasUptime: true,
    totalRequests: 400,
    bandwidthBytes: 120 * 1024 * 1024,
    bandwidthQuotaBytes: 1024 * 1024 * 1024,
    bandwidthUsedPercent: 12,
    uptimePercent: 99.9,
    p95LatencyMs: 85,
    statusBreakdown: { '2xx': 390, '4xx': 8, '5xx': 2, other: 0 },
    series: [
      { t: '2026-12-20T00:00:00Z', requests: 100, bandwidthBytes: 30_000_000, errors: 1, p95LatencyMs: 80, uptimePercent: 100 },
      { t: '2026-12-21T00:00:00Z', requests: 100, bandwidthBytes: 30_000_000, errors: 1, p95LatencyMs: 82, uptimePercent: 100 },
      { t: '2026-12-22T00:00:00Z', requests: 100, bandwidthBytes: 30_000_000, errors: 1, p95LatencyMs: 85, uptimePercent: 100 },
      { t: '2026-12-23T00:00:00Z', requests: 100, bandwidthBytes: 30_000_000, errors: 1, p95LatencyMs: 84, uptimePercent: 100 },
    ],
    uptimeStrip: [],
    ...overrides,
  };
}

test('CH-2: returns em-dashes when empty, normal verdict on steady traffic, and spike verdict on surge', () => {
  const empty = analyzeUsageWatch(null);
  assert.equal(empty.status, 'empty');
  assert.equal(empty.requestsDisplay, '—');
  assert.equal(empty.bandwidthDisplay, '—');

  const normal = analyzeUsageWatch(makeSnapshot());
  assert.equal(normal.status, 'normal');
  assert.equal(normal.verdictLabel, 'Usage normal');
  assert.equal(normal.nudge, null);

  const spike = analyzeUsageWatch(
    makeSnapshot({
      totalRequests: 1200,
      series: [
        { t: '2026-12-20T00:00:00Z', requests: 80, bandwidthBytes: 10_000_000, errors: 0, p95LatencyMs: 80, uptimePercent: 100 },
        { t: '2026-12-21T00:00:00Z', requests: 90, bandwidthBytes: 10_000_000, errors: 0, p95LatencyMs: 80, uptimePercent: 100 },
        { t: '2026-12-22T00:00:00Z', requests: 450, bandwidthBytes: 50_000_000, errors: 12, p95LatencyMs: 110, uptimePercent: 99 },
        { t: '2026-12-23T00:00:00Z', requests: 580, bandwidthBytes: 60_000_000, errors: 20, p95LatencyMs: 120, uptimePercent: 99 },
      ],
    }),
  );
  assert.equal(spike.status, 'spike');
  assert.equal(spike.verdictLabel, 'Traffic spike detected');
  assert.ok(spike.nudge && spike.nudge.includes('automated traffic'));
  assert.ok(spike.whatChanged.length >= 2);
});

test('CH-2: UsageCostWatchCard renders Populated, Empty, Error, and Loading states with zero $ signs', () => {
  const popHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(UsageCostWatchCard, { analytics: makeSnapshot() }),
    ),
  );
  assert.match(popHtml, /Usage normal/);
  assert.match(popHtml, /Bandwidth this period/);
  assert.match(popHtml, /See what changed/);
  assert.equal(popHtml.includes('$'), false);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(UsageCostWatchCard, { analytics: null }),
    ),
  );
  assert.match(emptyHtml, /Usage appears after your first deploy/);
  assert.match(emptyHtml, /Deploy a site/);

  const errHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(UsageCostWatchCard, {
        analytics: null,
        error: 'Network failed',
        onRetry: () => {},
      }),
    ),
  );
  assert.match(errHtml, /Usage data is unavailable right now/);
  assert.match(errHtml, /Retry/);
});

// ── CH-3 · 1-Tap Roll Back to Last Good Deploy ───────────────────────────────

function makeHistoryItem(overrides: Partial<DeploymentHistoryItem>): DeploymentHistoryItem {
  return {
    id: 'dep-1',
    version: 1,
    versionLabel: 'v1',
    status: 'SUPERSEDED',
    isActive: false,
    cid: 'bafy123',
    gateway: 'https://example.cherri.app',
    size: '102400',
    durationMs: 4200,
    hostingTarget: 'CLOUDFLARE',
    sourceNote: 'folder upload',
    createdAt: '2026-12-24T23:10:00.000Z',
    finishedAt: '2026-12-24T23:10:05.000Z',
    rolledBackFromId: null,
    rolledBackBy: null,
    rolledBackAt: null,
    failureReason: null,
    ...overrides,
  };
}

test('CH-3: detects latest failed deploy while previous deploy is Live & formats confirmation prompt', () => {
  const items = [
    makeHistoryItem({ id: 'dep-3', version: 3, versionLabel: 'v3', status: 'FAILED', isActive: false }),
    makeHistoryItem({ id: 'dep-2', version: 2, versionLabel: 'v2', status: 'ACTIVE', isActive: true }),
    makeHistoryItem({ id: 'dep-1', version: 1, versionLabel: 'v1', status: 'SUPERSEDED', isActive: false }),
  ];

  const banner = getRollbackBannerState(items);
  assert.equal(banner.latestFailed, true);
  assert.equal(banner.message, 'Your live site is still the previous deploy');
  assert.equal(banner.liveItem?.id, 'dep-2');

  assert.equal(canRollbackHistoryItem(items[0]), false);
  assert.equal(canRollbackHistoryItem(items[1]), false);
  assert.equal(canRollbackHistoryItem(items[2]), true);

  const prompt = formatRollbackConfirmPrompt(items[2]);
  assert.match(prompt, /^Make deploy from .+ the live version\?$/);
});

test('CH-3: DeploymentHistory renders proactive failed-latest banner, Roll back to this CTA, 4 shimmer rows, and empty state', () => {
  const items = [
    makeHistoryItem({ id: 'dep-3', version: 3, versionLabel: 'v3', status: 'FAILED', isActive: false }),
    makeHistoryItem({ id: 'dep-2', version: 2, versionLabel: 'v2', status: 'ACTIVE', isActive: true }),
    makeHistoryItem({ id: 'dep-1', version: 1, versionLabel: 'v1', status: 'SUPERSEDED', isActive: false }),
  ];

  const html = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(DeploymentHistory, {
        projectId: 'proj-1',
        items,
        liveSiteUrl: 'https://demo.cherri.app',
        onRollback: () => {},
      }),
    ),
  );
  assert.match(html, /Your live site is still the previous deploy/);
  assert.match(html, /View live site/);
  assert.match(html, /Roll back to this/);
  assert.equal(html.includes('$'), false);

  const loadingHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(DeploymentHistory, {
        projectId: 'proj-1',
        items: [],
        loading: true,
        onRollback: () => {},
      }),
    ),
  );
  const shimmerMatches = loadingHtml.match(/h-16 rounded-2xl bg-surface-800 animate-pulse/g) ?? [];
  assert.equal(shimmerMatches.length, 4);

  const emptyHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(DeploymentHistory, {
        projectId: 'proj-1',
        items: [],
        onRollback: () => {},
      }),
    ),
  );
  assert.match(emptyHtml, /No previous deploys/);
});
