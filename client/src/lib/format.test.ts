import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration } from './format';

test('formatDuration renders milliseconds under one second', () => {
  assert.equal(formatDuration(240), '240 ms');
});

test('formatDuration renders seconds for longer steps', () => {
  assert.equal(formatDuration(1500), '1.5 s');
  assert.equal(formatDuration(12_000), '12 s');
});

test('formatDuration renders an em dash for missing values', () => {
  assert.equal(formatDuration(null), '—');
  assert.equal(formatDuration(undefined), '—');
});
