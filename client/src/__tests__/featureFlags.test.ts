import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { isFlagOn, normalizePublicFeatures } from '../lib/featureFlags';

const root = path.join(__dirname, '..', '..');
function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('client feature flags fail closed while loading, degraded, or missing', () => {
  assert.equal(isFlagOn({}, 'saved_searches'), false);
  assert.equal(isFlagOn({ saved_searches: true }, 'saved_searches', true), false);
  assert.equal(isFlagOn({ saved_searches: false }, 'saved_searches'), false);
  assert.equal(isFlagOn({ saved_searches: true }, 'saved_searches'), true);
  const bad = normalizePublicFeatures(null);
  assert.deepEqual(bad.flags, {});
  assert.equal(bad.degraded, true);
  const parsed = normalizePublicFeatures({ flags: { a_flag: true, b_flag: 'yes' }, degraded: false, updatedAt: 't' });
  assert.equal(parsed.flags.a_flag, true);
  assert.equal(parsed.flags.b_flag, false);
});

test('admin features panel is lazy, token stays out of localStorage, and exposes four states', () => {
  const app = read('src/App.tsx');
  assert.match(app, /lazy\(\(\) => import\('\.\/pages\/AdminFeatures'\)\)/);
  assert.match(app, /path: '\/admin\/features'/);
  assert.match(app, /FeatureFlagsProvider/);
  const page = read('src/pages/AdminFeatures.tsx');
  assert.match(page, /type="password"/);
  assert.equal(page.includes('localStorage'), false);
  assert.match(page, /state === 'loading'/);
  assert.match(page, /state === 'error'/);
  assert.match(page, /state === 'empty'/);
  assert.match(page, /state === 'success'/);
  assert.match(page, /min-h-\[44px\]/);
  assert.match(page, /min-w-\[44px\]/);
  assert.match(page, /#0FB5AE/);
  assert.match(page, /#0F1117/);
  assert.match(page, /Tier 0 — Utility & Craft/);
  assert.match(page, /Tier 1 — Monetization \(Paused\)/);
  assert.match(page, /Tier 2 — Regulated \/ Legal-Locked/);
  const lib = read('src/lib/featureFlags.ts');
  assert.match(lib, /sessionStorage/);
  assert.equal(lib.includes('localStorage'), false);
});

test('pricing cards say Pi instead of the pi glyph', () => {
  for (const file of ['src/pages/Pricing.tsx', 'src/pages/Landing.tsx', 'src/pages/PricingNew.tsx']) {
    assert.equal(read(file).includes('π'), false, file);
  }
  assert.match(read('src/pages/Pricing.tsx'), />Pi</);
  assert.match(read('src/pages/Landing.tsx'), />Pi</);
});

test('admin panel uses server tier1_paused instead of a hardcoded Tier 1 pause', () => {
  const page = read('src/pages/AdminFeatures.tsx');
  assert.match(page, /tier1_paused/);
  assert.match(page, /tier1Paused && flag\.compliance_tier === 1 && !flag\.enabled/);
  assert.equal(page.includes('const pausedTier1 = flag.compliance_tier === 1 && !flag.enabled'), false);
  assert.match(page, /useState\(true\)/);
});
