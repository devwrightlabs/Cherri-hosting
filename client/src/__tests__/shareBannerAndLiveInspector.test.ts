import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  PI_INVITE_REWARDS_COPY,
  PI_SHARE_COPIED_TOAST,
  isPiInviteRewardsEligible,
  mentionsInviteReward,
  parseInviteRewardsFlag,
  piShareBannerBody,
} from '../lib/piShareBanner';
import PiShareBanner from '../components/PiShareBanner';
import { ToastProvider } from '../components/ui/Toast';
import { PLAN_TIERS } from '../lib/pricingCatalog';
import { matchTierHash, tierAnchorId, tierDeepLink } from '../lib/pricingTierHash';
import {
  isAllowedLiveInspectUrl,
  liveResultToPastedHeaders,
  normalizeLiveInspectInput,
} from '../lib/liveReadinessInspect';
import { inspectPiNetReadiness } from '../lib/pinetReadinessInspector';

const repo = path.join(__dirname, '..', '..', '..');
const workerUrl = pathToFileURL(path.join(repo, 'pages', '_worker.js')).href;

function renderBanner(eligible?: boolean | string): string {
  return renderToStaticMarkup(
    React.createElement(ToastProvider, null, React.createElement(PiShareBanner, { eligible })),
  );
}

// ── Feature A: fail-closed PiShareBanner ───────────────────────────────────

test('share banner: eligibility is fail-closed by default', () => {
  assert.equal(isPiInviteRewardsEligible(undefined, undefined), false);
  assert.equal(isPiInviteRewardsEligible(undefined, ''), false);
  assert.equal(isPiInviteRewardsEligible(undefined, 'false'), false);
  assert.equal(isPiInviteRewardsEligible(undefined, 'TRUE'), false);
  assert.equal(isPiInviteRewardsEligible(undefined, '1'), false);
  assert.equal(isPiInviteRewardsEligible(false, 'true'), false);
  assert.equal(parseInviteRewardsFlag(true), true);
  assert.equal(isPiInviteRewardsEligible(undefined, 'true'), true);
  assert.equal(isPiInviteRewardsEligible(true, undefined), true);
});

test('share banner: ineligible copy has no 1 Pi reward promise', () => {
  const body = piShareBannerBody(false);
  assert.equal(mentionsInviteReward(body), false);
  assert.doesNotMatch(body, /1 Pi/);
  const html = renderBanner();
  assert.match(html, /Share via Pi Browser/);
  assert.match(html, />Share</);
  assert.doesNotMatch(html, /1 Pi/);
  assert.doesNotMatch(html, /Invite Rewards/);
  assert.doesNotMatch(html, /\$/);
  assert.doesNotMatch(html, /π/);
  assert.match(html, /data-pi-share-banner="generic"/);
});

test('share banner: eligible shows the exact verified Dec 23 copy', () => {
  assert.equal(
    PI_INVITE_REWARDS_COPY,
    "Look for the 1 Pi Invite Rewards badge in Pi Browser's Share drawer, while rewards last",
  );
  assert.equal(piShareBannerBody(true), PI_INVITE_REWARDS_COPY);
  const html = renderBanner(true);
  assert.match(html, /Look for the 1 Pi Invite Rewards badge in Pi Browser/);
  assert.match(html, /while rewards last/);
  assert.match(html, /data-pi-share-banner="eligible"/);
  const explicitFalse = renderBanner(false);
  assert.doesNotMatch(explicitFalse, /Invite Rewards/);
});

test('share banner: clipboard fallback toast uses the matching verb', () => {
  assert.equal(PI_SHARE_COPIED_TOAST, 'Link copied to share in Pi Browser');
});

test('share banner: rendered on /deploy and /support, not added to the homepage', () => {
  const deploy = fs.readFileSync(path.join(repo, 'client/src/pages/Deploy.tsx'), 'utf8');
  const supportRoute = fs.readFileSync(path.join(repo, 'client/src/pages/PublicSupport.tsx'), 'utf8');
  const supportList = fs.readFileSync(path.join(repo, 'client/src/pages/Support.tsx'), 'utf8');
  const landing = fs.readFileSync(path.join(repo, 'client/src/pages/Landing.tsx'), 'utf8');
  assert.match(deploy, /<PiShareBanner \/>/);
  assert.match(supportRoute, /<PiShareBanner \/>/);
  assert.match(supportList, /<PiShareBanner \/>/);
  assert.doesNotMatch(landing, /PiShareBanner/);
});

// ── Feature B: SSRF allowlist ──────────────────────────────────────────────

test('readiness inspect: SSRF allowlist accepts only public pages.dev and pinet.com HTTPS URLs', async () => {
  // The Pages worker may only export its default handler, so load the validator from source.
  const src = fs.readFileSync(fileURLToPath(workerUrl), 'utf8');
  const start = src.indexOf('const READINESS_INSPECT_ERROR');
  const end = src.indexOf('async function fetchReadinessTarget');
  assert.ok(start > 0 && end > start, 'validator block present in pages/_worker.js');
  const sandbox: { URL: typeof URL; out?: { validate: (raw: unknown) => { ok: boolean; origin?: string }; error: string } } = { URL };
  vm.runInNewContext(src.slice(start, end) + '\nout = { validate: validateReadinessInspectUrl, error: READINESS_INSPECT_ERROR };', sandbox);
  const validate = sandbox.out!.validate;
  const worker = { READINESS_INSPECT_ERROR: sandbox.out!.error };
  assert.equal(typeof validate, 'function');

  for (const ok of ['https://cherri-hosting-app.pages.dev', 'https://pegpay9898.pinet.com', 'https://cherri-hosting-app.pages.dev/some/path']) {
    assert.equal(validate(ok).ok, true, ok);
    assert.equal(isAllowedLiveInspectUrl(ok), true, 'client ' + ok);
  }
  const rejected = [
    'http://cherri-hosting-app.pages.dev',
    'http://127.0.0.1',
    'https://127.0.0.1',
    'https://169.254.169.254',
    'https://169.254.169.254.pages.dev.evil.com',
    'https://evil.com',
    'https://pages.dev.evil.com',
    'https://pinet.com.evil.com',
    'https://user:pass@foo.pages.dev',
    'https://localhost',
    'https://[::1]/',
    'ftp://foo.pages.dev',
    'https://foo.pages.dev:8443/',
    '',
  ];
  for (const bad of rejected) {
    assert.equal(validate(bad).ok, false, bad);
    assert.equal(isAllowedLiveInspectUrl(bad), false, 'client ' + bad);
  }
  assert.equal(validate(null).ok, false);
  assert.equal(worker.READINESS_INSPECT_ERROR, 'Only public *.pages.dev, *.pinet.com, and the MoveBox and ScopeLock workers.dev HTTPS URLs are allowed.');
});

test('readiness inspect: endpoint returns 400 JSON for blocked URLs without fetching', async () => {
  const worker = (await import(workerUrl)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  for (const bad of ['http://127.0.0.1', 'https://example.com', 'https://user:pass@foo.pages.dev']) {
    const res = await worker.fetch(
      new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent(bad)),
      {},
    );
    assert.equal(res.status, 400, bad);
    assert.deepEqual(await res.json(), { error: 'Only public *.pages.dev, *.pinet.com, and the MoveBox and ScopeLock workers.dev HTTPS URLs are allowed.' });
  }
  const post = await worker.fetch(
    new Request('https://cherri.test/api/readiness/inspect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: 'https://169.254.169.254/' }),
    }),
    {},
  );
  assert.equal(post.status, 400);
});

test('readiness inspect: live metadata feeds the existing six-check scorecard', () => {
  const pasted = liveResultToPastedHeaders({
    url: 'https://cherri-hosting-app.pages.dev/',
    status: 200,
    headers: {
      csp: "default-src 'self'; script-src 'self' https://sdk.minepi.com; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
      xFrameOptions: null,
      xRobotsTag: null,
      contentType: 'text/html; charset=utf-8',
    },
    validationKey: { status: 200, contentType: 'text/plain; charset=utf-8', nonEmpty: true },
  });
  const report = inspectPiNetReadiness({ pastedText: pasted, files: [] });
  assert.equal(report.checks.length, 6);
  const byId = Object.fromEntries(report.checks.map((c) => [c.id, c.status]));
  assert.equal(byId['csp-frame-ancestors'], 'pass');
  assert.equal(byId['x-frame-options'], 'pass');
  assert.equal(byId['validation-key'], 'pass');
  assert.equal(normalizeLiveInspectInput('my-app.pages.dev'), 'https://my-app.pages.dev');
});

// ── Feature C: /pricing#tier-<id> deep links ────────────────────────────────

test('pricing deep link: every landing tier links to its own /pricing#tier-<id>', () => {
  assert.deepEqual(
    PLAN_TIERS.map((t) => tierDeepLink(t.key)),
    ['/pricing#tier-free', '/pricing#tier-tier1', '/pricing#tier-tier2', '/pricing#tier-tier3'],
  );
  for (const tier of PLAN_TIERS) {
    assert.equal(matchTierHash('#' + tierAnchorId(tier.key), PLAN_TIERS), tier.key);
    assert.equal(matchTierHash(tierDeepLink(tier.key).split('#')[1], PLAN_TIERS), tier.key);
  }
  const landing = fs.readFileSync(path.join(repo, 'client/src/pages/Landing.tsx'), 'utf8');
  assert.match(landing, /to=\{tierDeepLink\(tier\.key\)\}/);
  const pricing = fs.readFileSync(path.join(repo, 'client/src/pages/Pricing.tsx'), 'utf8');
  assert.match(pricing, /id=\{tierAnchorId\(tier\.key\)\}/);
  assert.match(pricing, /ring-2 ring-\[#0FB5AE\]/);
  assert.match(pricing, /Selected from overview/);
});

test('pricing deep link: name aliases and unknown hashes', () => {
  assert.equal(matchTierHash('#tier-starter', PLAN_TIERS), 'FREE');
  assert.equal(matchTierHash('#tier-builder', PLAN_TIERS), 'TIER1');
  assert.equal(matchTierHash('#tier-pro', PLAN_TIERS), 'TIER2');
  assert.equal(matchTierHash('#tier-business', PLAN_TIERS), 'TIER3');
  assert.equal(matchTierHash('#tier-studio', PLAN_TIERS), 'TIER3');
  assert.equal(matchTierHash('#TIER-PRO', PLAN_TIERS), 'TIER2');
  assert.equal(matchTierHash('#plan-TIER2', PLAN_TIERS), 'TIER2');
  assert.equal(matchTierHash('#tier-unknown', PLAN_TIERS), null);
  assert.equal(matchTierHash('', PLAN_TIERS), null);
  assert.equal(matchTierHash('#faq', PLAN_TIERS), null);
  assert.equal(matchTierHash(null, PLAN_TIERS), null);
});
