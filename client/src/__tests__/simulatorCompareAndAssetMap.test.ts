import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_BROKEN_ASSET_BUNDLE,
  buildMissingAssetMap,
  missingAssetFixHint,
  resolveLocalReference,
} from '../lib/missingAssetMap';
import { analyzePreviewSource, SAMPLE_PI_APP_TEMPLATE } from '../lib/piBrowserFramePresets';

test('asset map: empty selection returns the empty state', () => {
  const report = buildMissingAssetMap([]);
  assert.equal(report.status, 'empty');
  assert.match(report.summary, /Choose your site files/);
});

test('asset map: resolves relative, root, and parent paths', () => {
  assert.equal(resolveLocalReference('index.html', 'css/app.css'), 'css/app.css');
  assert.equal(resolveLocalReference('pages/about.html', '../img/a.png'), 'img/a.png');
  assert.equal(resolveLocalReference('css/app.css', '/logo.svg'), 'logo.svg');
  assert.equal(resolveLocalReference('index.html', 'https://cdn.example/x.png'), null);
  assert.equal(resolveLocalReference('index.html', '#top'), null);
});

test('asset map: sample broken bundle flags missing files and a case mismatch', () => {
  const report = buildMissingAssetMap(SAMPLE_BROKEN_ASSET_BUNDLE);
  assert.equal(report.status, 'warn');
  const refs = report.findings.map((f) => f.reference).sort();
  assert.deepEqual(refs, ['../images/bg.webp', 'css/Theme.css', 'images/hero.png']);
  const mismatch = report.findings.find((f) => f.reference === 'css/Theme.css');
  assert.equal(mismatch?.kind, 'case-mismatch');
  assert.equal(mismatch?.suggestion, 'css/theme.css');
  assert.match(missingAssetFixHint(mismatch!), /Match the letter case/);
  assert.equal(report.findings.some((f) => f.reference.includes('minepi')), false);
});

test('asset map: healthy bundle passes, including srcset and css url()', () => {
  const report = buildMissingAssetMap([
    {
      path: 'index.html',
      content: '<link href="./style.css" rel="stylesheet"><img src="img/a.png" srcset="img/a.png 1x, img/a@2x.png 2x"><a href="#main">Skip</a>',
    },
    { path: 'style.css', content: '@import "base.css"; body{background:url(img/bg.png)}' },
    { path: 'base.css', content: 'p{margin:0}' },
    { path: 'img/a.png' },
    { path: 'img/a@2x.png' },
    { path: 'img/bg.png' },
  ]);
  assert.equal(report.status, 'pass');
  assert.equal(report.findings.length, 0);
  assert.ok(report.referencesChecked >= 5);
});

test('asset map: nested dist folder still resolves root-relative assets', () => {
  const report = buildMissingAssetMap([
    { path: 'dist/index.html', content: '<script src="/assets/app.js"></script><img src="/assets/missing.png">' },
    { path: 'dist/assets/app.js' },
  ]);
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].reference, '/assets/missing.png');
});

test('simulator source checks: sample template passes viewport and safe-area rules', () => {
  const checks = analyzePreviewSource(SAMPLE_PI_APP_TEMPLATE);
  assert.equal(checks.length, 4);
  assert.equal(checks.find((c) => c.id === 'viewport')?.status, 'pass');
  assert.equal(checks.find((c) => c.id === 'viewport-fit')?.status, 'pass');
  assert.equal(checks.find((c) => c.id === 'leaves-pi-browser')?.status, 'pass');
});

test('simulator source checks: warns on missing viewport, no safe-area css, and _blank links', () => {
  const checks = analyzePreviewSource('<html><body><a href="https://example.com" target="_blank">Out</a><script>window.open("/x")</script></body></html>');
  assert.equal(checks.find((c) => c.id === 'viewport')?.status, 'warn');
  assert.equal(checks.find((c) => c.id === 'viewport-fit')?.status, 'warn');
  assert.equal(checks.find((c) => c.id === 'safe-area-css')?.status, 'warn');
  assert.equal(checks.find((c) => c.id === 'leaves-pi-browser')?.status, 'warn');
  assert.match(checks.find((c) => c.id === 'leaves-pi-browser')!.message, /2 link/);
});

test('simulator UI exposes compare-both and live URL preview without unsafe HTML injection', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../components/deploy/PiBrowserFrameSimulator.tsx', import.meta.url), 'utf8');
  assert.match(src, /Compare both phones/);
  assert.match(src, /Preview live URL/);
  assert.match(src, /isAllowedLiveInspectUrl/);
  assert.equal(src.includes('dangerouslySetInnerHTML'), false);
  const map = readFileSync(new URL('../components/deploy/MissingAssetMap.tsx', import.meta.url), 'utf8');
  assert.equal(map.includes('dangerouslySetInnerHTML'), false);
  assert.equal(/\$\d|USD/.test(map), false);
  assert.equal(map.includes('π'), false);
});
