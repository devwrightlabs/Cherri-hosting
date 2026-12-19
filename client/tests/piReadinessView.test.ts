import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatOrganicCount,
  scoreRingOffset,
  scoreTone,
} from '../src/lib/piReadinessView';

test('scoreTone maps honest score bands', () => {
  assert.equal(scoreTone(0), 'red');
  assert.equal(scoreTone(45), 'amber');
  assert.equal(scoreTone(80), 'live');
});

test('scoreRingOffset is full circumference at 0 and empty at 100', () => {
  const c = 100;
  assert.equal(scoreRingOffset(0, c), 100);
  assert.equal(scoreRingOffset(100, c), 0);
  assert.equal(scoreRingOffset(50, c), 50);
});

test('formatOrganicCount never fabricates a missing or negative value', () => {
  assert.equal(formatOrganicCount(0), '0');
  assert.equal(formatOrganicCount(12.9), '12');
  assert.equal(formatOrganicCount(-3), '0');
  assert.equal(formatOrganicCount(Number.NaN), '0');
});
