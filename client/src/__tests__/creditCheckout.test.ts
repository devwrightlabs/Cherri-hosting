import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const panel = fs.readFileSync(
  path.join(__dirname, '..', 'components', 'billing', 'UsageSpendCapsPanel.tsx'),
  'utf8',
);

test('credit top-up opens an itemized confirm sheet before Pi.createPayment', () => {
  assert.match(panel, /PaymentConfirmSheet/);
  assert.match(panel, /setPendingPack/);
  assert.match(panel, /Send \{formatPi\(details\.totalPi\)\} Pi|totalPi: pendingPack\.pricePi/);
  assert.match(panel, /onCancel=\{\(\) => setPendingPack\(null\)\}/);
  const buyPackStart = panel.indexOf('async function buyPack');
  const clickHandler = panel.indexOf('onClick={() => setPendingPack');
  assert.ok(clickHandler > 0);
  assert.ok(panel.indexOf('window.Pi.createPayment') > buyPackStart);
  assert.equal(panel.includes('onClick={() => void buyPack(featured)}'), false);
});
