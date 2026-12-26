import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  analyzePreUploadFiles,
  excludeSecretFiles,
  isSecretFilePath,
  secretExclusionToast,
  SAMPLE_PREUPLOAD_BUNDLES,
} from '../lib/preUploadReview';
import {
  inspectPiNetReadiness,
  buildHeadersSnippet,
  buildWorkerSnippet,
  PINET_CSP,
} from '../lib/pinetReadinessInspector';
import {
  PI_BROWSER_FRAME_PRESETS,
  SAMPLE_PI_APP_TEMPLATE,
  frameCallouts,
  frameScale,
  getFramePreset,
  measurePreviewDocument,
} from '../lib/piBrowserFramePresets';
import PreUploadReviewCard from '../components/deploy/PreUploadReviewCard';

// ── 1-tap "Exclude secret files & continue" ─────────────────────────────────

test('exclude: recognizes .env, .env.*, *.pem, *.key, id_rsa, id_ed25519 and .ssh paths', () => {
  for (const p of ['.env', '.env.production', 'config/.env.local', 'certs/server.pem', 'ssl/site.KEY', 'id_rsa', 'home/.ssh/config', 'keys/id_ed25519']) {
    assert.equal(isSecretFilePath(p), true, p);
  }
  for (const p of ['index.html', 'assets/app.js', 'validation-key.txt', 'environment.js', 'keyboard.png']) {
    assert.equal(isSecretFilePath(p), false, p);
  }
});

test('exclude: strips secret files in place and re-running analyze clears the secret warning', () => {
  const staged = [
    { path: 'index.html', size: 2000 },
    { path: 'assets/app.js', size: 5000 },
    { path: '.env', size: 120 },
    { path: '.env.production', size: 200 },
    { path: 'certs/server.pem', size: 900 },
  ];
  const before = analyzePreUploadFiles(staged);
  assert.equal(before.hasSecretWarning, true);

  const { kept, excluded, excludedPaths } = excludeSecretFiles(staged);
  assert.equal(excluded.length, 3);
  assert.deepEqual(excludedPaths, ['.env', '.env.production', 'certs/server.pem']);
  assert.deepEqual(kept.map((f) => f.path), ['index.html', 'assets/app.js']);
  assert.equal(staged.length, 5, 'input list is not mutated');

  const after = analyzePreUploadFiles(kept);
  assert.equal(after.hasSecretWarning, false);
  assert.equal(after.readyToDeploy, true);
  assert.equal(after.includedCount, 2);
  assert.equal(secretExclusionToast(excluded.length, after.readyToDeploy), 'Excluded 3 secret file(s) — ready to deploy');
});

test('exclude: works on the interactive sample bundle with issues', () => {
  const sample = SAMPLE_PREUPLOAD_BUNDLES[1];
  const { kept, excluded } = excludeSecretFiles(sample.files);
  assert.equal(excluded.length, 1);
  assert.equal(excluded[0].path, '.env.production');
  const after = analyzePreUploadFiles(kept);
  assert.equal(after.hasSecretWarning, false);
  // Nested index.html remains, so the toast must not claim "ready to deploy".
  assert.equal(after.readyToDeploy, false);
  assert.match(secretExclusionToast(1, after.readyToDeploy), /^Excluded 1 secret file\(s\) — review/);
});

test('exclude: PreUploadReviewCard shows a >=44px 1-tap CTA only when secrets are flagged and a handler exists', () => {
  const review = analyzePreUploadFiles(SAMPLE_PREUPLOAD_BUNDLES[1].files);
  const withHandler = renderToStaticMarkup(
    React.createElement(PreUploadReviewCard, { review, onExcludeSecrets: () => {}, isPreviewOnly: true }),
  );
  assert.match(withHandler, /Exclude secret files &amp; continue/);
  assert.match(withHandler, /min-h-\[48px\]/);

  const withoutHandler = renderToStaticMarkup(React.createElement(PreUploadReviewCard, { review }));
  assert.equal(withoutHandler.includes('Exclude secret files'), false);

  const clean = analyzePreUploadFiles(SAMPLE_PREUPLOAD_BUNDLES[0].files);
  const cleanHtml = renderToStaticMarkup(
    React.createElement(PreUploadReviewCard, { review: clean, onExcludeSecrets: () => {} }),
  );
  assert.equal(cleanHtml.includes('Exclude secret files'), false);

  const excluded = analyzePreUploadFiles(excludeSecretFiles(SAMPLE_PREUPLOAD_BUNDLES[1].files).kept);
  const noticeHtml = renderToStaticMarkup(
    React.createElement(PreUploadReviewCard, {
      review: excluded,
      onExcludeSecrets: () => {},
      excludedNotice: 'Excluded 1 secret file(s) — review the remaining checks before you deploy',
    }),
  );
  assert.match(noticeHtml, /Excluded 1 secret file\(s\)/);
  assert.equal(noticeHtml.includes('$'), false);
});

// ── PiNet Readiness Inspector ───────────────────────────────────────────────

function statusOf(report: ReturnType<typeof inspectPiNetReadiness>, id: string) {
  return report.checks.find((c) => c.id === id)?.status;
}

test('inspector: Cherri-style ready headers + bundle pass all six checks', () => {
  const report = inspectPiNetReadiness({
    pastedText: `HTTP/2 200\ncontent-security-policy: ${PINET_CSP}\n\nHTTP/2 404\nx-robots-tag: noindex, nofollow\n\n/validation-key.txt 200 text/plain`,
    files: [
      { path: 'index.html', content: '<script src="https://sdk.minepi.com/pi-sdk.js"></script><script>Pi.init({ version: "2.0", sandbox: true });</script>' },
      { path: 'validation-key.txt', content: 'abc' },
    ],
  });
  assert.equal(report.checks.length, 6);
  for (const c of report.checks) assert.equal(c.status, 'pass', `${c.id}: ${c.detail}`);
  assert.equal(report.overall, 'pass');
  assert.equal(report.score, 100);
  assert.deepEqual(report.gaps, []);
});

test('inspector: flags X-Frame-Options, unsafe-inline script-src, missing frame-ancestors, robots on 200, missing key, non-sandbox Pi.init', () => {
  const report = inspectPiNetReadiness({
    pastedText: "HTTP/2 200\ncontent-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline'\nx-frame-options: DENY\nx-robots-tag: noindex",
    files: [{ path: 'dist/index.html', content: '<script>Pi.init({ version: "2.0" });</script>' }],
  });
  assert.equal(statusOf(report, 'csp-frame-ancestors'), 'fail');
  assert.equal(statusOf(report, 'x-frame-options'), 'fail');
  assert.equal(statusOf(report, 'script-src-unsafe-inline'), 'fail');
  assert.equal(statusOf(report, 'validation-key'), 'fail');
  assert.equal(statusOf(report, 'sandbox-pi-init'), 'fail');
  assert.equal(statusOf(report, 'x-robots-tag'), 'fail');
  assert.equal(report.overall, 'fail');
  assert.equal(report.counts.fail, 6);
});

test('inspector: reads a Cloudflare _headers file and a pages/_worker.js bundle', () => {
  const headersFile = `/*\n  Content-Security-Policy: ${PINET_CSP}\n  X-Content-Type-Options: nosniff\n\n/validation-key.txt\n  Content-Type: text/plain; charset=utf-8\n`;
  const worker = `function withPageHeaders(res){ const out = new Response(res.body, res);
    if (out.status === 404) out.headers.set('X-Robots-Tag', 'noindex, nofollow');
    else out.headers.delete('X-Robots-Tag');
    out.headers.delete('X-Frame-Options');
    return out; }`;
  const report = inspectPiNetReadiness({
    files: [
      { path: 'dist/_headers', content: headersFile },
      { path: 'dist/pages/_worker.js', content: worker },
      { path: 'dist/index.html', content: 'Pi.init({ version: "2.0", sandbox: true })' },
      { path: 'dist/validation-key.txt' },
    ],
  });
  assert.equal(statusOf(report, 'csp-frame-ancestors'), 'pass');
  assert.equal(statusOf(report, 'x-frame-options'), 'pass');
  assert.equal(statusOf(report, 'x-robots-tag'), 'pass');
  assert.equal(statusOf(report, 'validation-key'), 'pass');
  assert.equal(statusOf(report, 'sandbox-pi-init'), 'pass');
});

test('inspector: _headers that applies X-Robots-Tag to /* fails the robots rule', () => {
  const report = inspectPiNetReadiness({
    files: [{ path: '_headers', content: `/*\n  Content-Security-Policy: ${PINET_CSP}\n  X-Robots-Tag: noindex\n` }],
  });
  assert.equal(statusOf(report, 'x-robots-tag'), 'fail');
});

test('inspector: meta CSP frame-ancestors is a warning (browsers ignore it)', () => {
  const report = inspectPiNetReadiness({
    files: [{ path: 'index.html', content: `<meta http-equiv="Content-Security-Policy" content="${PINET_CSP}">` }],
  });
  assert.equal(statusOf(report, 'csp-frame-ancestors'), 'warn');
});

test('inspector: fix snippets are tailored to detected gaps and contain no $', () => {
  const gaps = ['x-frame-options', 'validation-key', 'csp-frame-ancestors'] as const;
  const headers = buildHeadersSnippet([...gaps]);
  assert.match(headers, /! X-Frame-Options/);
  assert.match(headers, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com https:\/\/sandbox\.minepi\.com/);
  assert.match(headers, /\/validation-key\.txt\n {2}Content-Type: text\/plain/);
  const worker = buildWorkerSnippet([...gaps]);
  assert.match(worker, /headers\.delete\('X-Frame-Options'\)/);
  assert.match(worker, /out\.status === 404\) out\.headers\.set\('X-Robots-Tag', 'noindex, nofollow'\)/);
  assert.match(worker, /url\.pathname === '\/validation-key\.txt'/);
  assert.equal(headers.includes('$'), false);
  assert.equal(worker.includes('$'), false);

  const noKeyGap = buildWorkerSnippet(['x-frame-options']);
  assert.equal(noKeyGap.includes('/validation-key.txt'), false);

  const report = inspectPiNetReadiness({ pastedText: 'x-frame-options: SAMEORIGIN' });
  assert.ok(report.gaps.includes('x-frame-options'));
  assert.match(report.headersSnippet, /! X-Frame-Options/);
});

// ── Pi Browser frame simulator presets ──────────────────────────────────────

test('simulator: presets are exactly 390×844 and 375×812 with safe-area insets', () => {
  assert.deepEqual(PI_BROWSER_FRAME_PRESETS.map((p) => [p.width, p.height]), [[390, 844], [375, 812]]);
  assert.equal(getFramePreset('375x812').device, 'iPhone SE/Mini Pi Browser');
  assert.equal(getFramePreset('390x844').device, 'iPhone 14/15 Pi Browser');
  for (const p of PI_BROWSER_FRAME_PRESETS) {
    assert.ok(p.safeAreaTop >= 44 && p.safeAreaBottom >= 34);
  }
});

test('simulator: frame scales down to fit narrow screens and never scales up', () => {
  assert.equal(frameScale(390, 350), 350 / 390);
  assert.equal(frameScale(390, 800), 1);
  assert.equal(frameScale(375, 0), 1);
});

test('simulator: callouts report overflow, small tap targets and tiny text', () => {
  const preset = getFramePreset('390x844');
  const ok = frameCallouts({ scrollWidth: 390, clientWidth: 390, smallTapTargets: [], tinyTextCount: 0 }, preset);
  assert.ok(ok.every((c) => c.status === 'pass'));
  const bad = frameCallouts({ scrollWidth: 520, clientWidth: 390, smallTapTargets: ['button: Go'], tinyTextCount: 2 }, preset);
  assert.ok(bad.every((c) => c.status === 'warn'));
  assert.match(bad[0].message, /Horizontal overflow/);
  assert.deepEqual(frameCallouts(null, preset), []);
});

test('simulator: sample template is Pi-only, mobile viewport, and needs no inline scripts', () => {
  assert.equal(SAMPLE_PI_APP_TEMPLATE.includes('$'), false);
  assert.match(SAMPLE_PI_APP_TEMPLATE, /width=device-width/);
  assert.equal(/<script/i.test(SAMPLE_PI_APP_TEMPLATE), false);
  assert.equal(typeof measurePreviewDocument, 'function');
});
