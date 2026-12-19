import test from 'node:test';
import assert from 'node:assert/strict';
import { meterPercent, meterTone, formatMicroPi } from '../src/lib/usageMeters.ts';

test('meterPercent uses integer division against the cap', () => {
  assert.equal(meterPercent('80', '100'), 80);
  assert.equal(meterPercent(100, 100), 100);
  assert.equal(meterPercent(0, 100), 0);
  assert.equal(meterPercent(5, 0), 100);
});

test('meterTone marks 80% warning and 100% cap states', () => {
  assert.equal(meterTone(79), 'ok');
  assert.equal(meterTone(80), 'warn');
  assert.equal(meterTone(100), 'cap');
});

test('formatMicroPi renders 190 Pi from integer microPi', () => {
  assert.equal(formatMicroPi('190000000'), '190');
  assert.equal(formatMicroPi('1500000'), '1.5');
});
