import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('homepage no longer hardcodes the legacy 44 Pi Pro price', () => {
  const landing = read('src/pages/Landing.tsx');
  const constants = read('src/lib/constants.ts');
  assert.equal(landing.includes('TIER2_PRICE_PI'), false);
  assert.equal(landing.includes('44 π'), false);
  assert.equal(constants.includes('TIER2_PRICE_PI'), false);
});

test('homepage and pricing share the four USD-pegged plan names and anchors', () => {
  const landing = read('src/pages/Landing.tsx');
  const pricing = read('src/pages/Pricing.tsx');
  const catalog = read('src/lib/pricingCatalog.ts');
  assert.match(catalog, /name: 'Starter'/);
  assert.match(catalog, /name: 'Builder'/);
  assert.match(catalog, /name: 'Pro'/);
  assert.match(catalog, /name: 'Business'/);
  assert.match(catalog, /usd:\s*35/);
  assert.match(catalog, /usd:\s*143/);
  assert.match(catalog, /usd:\s*350/);
  assert.match(landing, /PLAN_TIERS/);
  assert.match(pricing, /PLAN_TIERS/);
  assert.match(landing, /from '\.\.\/lib\/pricingCatalog'/);
  assert.match(pricing, /from '\.\.\/lib\/pricingCatalog'/);
});

test('unshipped Pi domain features stay flagged and render as one compact Roadmap note', () => {
  const catalog = read('src/lib/pricingCatalog.ts');
  assert.match(catalog, /5 Pi domains/);
  assert.match(catalog, /soon:\s*true/);
  for (const file of ['src/pages/Landing.tsx', 'src/pages/Pricing.tsx']) {
    const src = read(file);
    assert.match(src, /Roadmap/);
    assert.match(src, /data-plan-roadmap/);
    // No per-feature "Soon" chips on pricing cards.
    assert.equal(/\n\s*Soon\s*\n/.test(src), false, `${file} still renders a Soon chip`);
    assert.equal(src.includes("'5 Pi domains'"), false);
    assert.equal(src.includes("'Multi-domain mapping'"), false);
  }
});

test('pricing card fee copy matches the PegPay 0% fee message on every plan', () => {
  const catalog = read('src/lib/pricingCatalog.ts');
  const feeLines = catalog.match(/feeLine: '[^']*'/g) ?? [];
  assert.equal(feeLines.length, 4);
  for (const line of feeLines) {
    assert.equal(line, "feeLine: 'PegPay checkout — 0% fee, paid in Pi'");
  }
  assert.equal(/[1-9]\d*(\.\d+)?% fee/.test(catalog), false);
  assert.equal(/lowest Pi fees/i.test(catalog), false);
  assert.equal(catalog.includes('feeGreen'), false);
});

test('pricing FAQ describes Cloudflare Edge as default and IPFS as optional', () => {
  const pricing = `${read('src/pages/Pricing.tsx')}\n${read('src/lib/pricingCatalog.ts')}`;
  assert.equal(pricing.includes('Your existing deployments stay live on IPFS'), false);
  assert.equal(pricing.includes('The directory structure is preserved on IPFS'), false);
  assert.match(pricing, /Cloudflare Edge/);
  assert.match(pricing, /IPFS add-on|optional add-on|optional IPFS/i);
});

test('homepage and pricing header logo links meet the 44px tap target', () => {
  assert.match(read('src/pages/Landing.tsx'), /inline-flex min-h-\[44px\] items-center gap-2/);
  assert.match(read('src/pages/Pricing.tsx'), /inline-flex min-h-\[44px\] items-center gap-2/);
});

test('pricing UI labels estimated Pi rates instead of hanging on updating copy', () => {
  const pricing = read('src/pages/Pricing.tsx');
  const landing = read('src/pages/Landing.tsx');
  assert.match(pricing, /isEstimate|Estimated|preview rate|fallback/i);
  assert.match(landing, /billingApi\.pricing|isEstimate|Estimated/i);
  assert.match(pricing, /Try again/);
});
