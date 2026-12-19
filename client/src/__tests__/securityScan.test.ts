import test from 'node:test';
import assert from 'node:assert/strict';
import {
  quotaPercent,
  scanBadgeVariant,
  scanStatusLabel,
  severityLabel,
} from '../lib/securityScan.ts';

test('scan badges map PASS/WARN/BLOCKED to distinct tones', () => {
  assert.equal(scanBadgeVariant('PASS'), 'success');
  assert.equal(scanBadgeVariant('WARN'), 'warning');
  assert.equal(scanBadgeVariant('BLOCKED'), 'error');
  assert.equal(scanStatusLabel('BLOCKED'), 'Blocked');
});

test('quota percent clamps to 0–100', () => {
  assert.equal(quotaPercent(0, 60), 0);
  assert.equal(quotaPercent(30, 60), 50);
  assert.equal(quotaPercent(90, 60), 100);
  assert.equal(quotaPercent(10, 0), 0);
});

test('severity labels are human readable', () => {
  assert.equal(severityLabel('critical'), 'Critical');
});
