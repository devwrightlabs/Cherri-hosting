import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('phone shell stays within a 430px column', () => {
  const files = [
    'src/components/AppShell.tsx',
    'src/components/TopBar.tsx',
    'src/components/BottomTabBar.tsx',
    'src/pages/Landing.tsx',
    'src/pages/Pricing.tsx',
    'src/pages/Legal.tsx',
    'src/pages/OperatorReview.tsx',
  ];
  for (const file of files) {
    const src = read(file);
    assert.match(src, /max-w-\[430px\]/);
    assert.equal(src.includes('max-w-screen-sm'), false, `${file} still uses max-w-screen-sm`);
  }
  assert.match(read('src/components/AppShell.tsx'), /overflow-x-hidden/);
  assert.match(read('src/components/AppShell.tsx'), /px-4/);
});

test('viewport uses cover fit and the slate theme color', () => {
  const html = read('index.html');
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /#0F1117/);
});

test('brand tokens use teal on deep slate', () => {
  const css = read('src/index.css');
  const tw = read('tailwind.config.js');
  assert.match(css, /#0F1117/);
  assert.match(css, /#0FB5AE/);
  assert.match(tw, /#0FB5AE/);
  assert.match(tw, /#0F1117/);
  assert.doesNotMatch(tw, /#E23B4A/);
});

test('legal routes and checkout copy are present', () => {
  const app = read('src/App.tsx');
  const checkout = read('src/components/billing/PaymentConfirmSheet.tsx');
  assert.match(app, /path: '\/terms'/);
  assert.match(app, /path: '\/privacy'/);
  assert.match(app, /path: '\/refunds'/);
  assert.match(read('src/pages/Legal.tsx'), /billingApi\.requestRefund/);
  assert.match(read('src/pages/Legal.tsx'), /Request review/);
  assert.match(checkout, /You&apos;ll confirm in your Pi Wallet/);
  assert.match(checkout, /Send \{formatPi\(details\.totalPi\)\} Pi/);
  assert.match(checkout, /Cancel/);
});

test('data-backed screens expose Try again and avoid banned button copy', () => {
  const files = [
    'src/pages/Dashboard.tsx',
    'src/pages/Projects.tsx',
    'src/pages/Billing.tsx',
    'src/pages/Account.tsx',
    'src/pages/Support.tsx',
    'src/pages/ProjectDetail.tsx',
    'src/pages/Pricing.tsx',
    'src/pages/Landing.tsx',
  ];
  const banned = ['Get started', 'Submit', 'Oops'];
  for (const file of files) {
    const src = read(file);
    for (const phrase of banned) {
      const re = new RegExp(`\\b${phrase}\\b`);
      assert.equal(re.test(src), false, `${file} contains banned copy: ${phrase}`);
    }
  }
  assert.match(read('src/components/ui/ErrorState.tsx'), /Try again/);
});
