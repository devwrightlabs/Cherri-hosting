import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAdmin,
  canDeploy,
  chartMax,
  formatLatency,
  formatUptime,
  nearestIndex,
  roleLabel,
  sparklinePoints,
} from './analyticsCharts';

test('sparklinePoints returns empty string for no values', () => {
  assert.equal(sparklinePoints([], 100, 40), '');
});

test('sparklinePoints maps recorded values without inventing points', () => {
  const pts = sparklinePoints([0, 10], 100, 40, 0);
  const pairs = pts.split(' ');
  assert.equal(pairs.length, 2);
  assert.equal(pairs[0], '0.0,40.0');
  assert.equal(pairs[1], '100.0,0.0');
});

test('chartMax never returns 0 so empty charts do not divide by zero', () => {
  assert.equal(chartMax([]), 1);
  assert.equal(chartMax([0, 0]), 1);
  assert.equal(chartMax([3, 9, 2]), 9);
});

test('nearestIndex clamps to the series', () => {
  assert.equal(nearestIndex(0, 0, 100, 5), 0);
  assert.equal(nearestIndex(100, 0, 100, 5), 4);
});

test('format helpers show an em dash when a metric was not recorded', () => {
  assert.equal(formatLatency(null), '—');
  assert.equal(formatUptime(null), '—');
  assert.equal(formatLatency(42), '42 ms');
  assert.equal(formatUptime(99.5), '99.50%');
});

test('role helpers gate deploy and admin actions', () => {
  assert.equal(roleLabel('VIEWER'), 'Viewer');
  assert.equal(canDeploy('VIEWER'), false);
  assert.equal(canDeploy('DEPLOYER'), true);
  assert.equal(canAdmin('DEPLOYER'), false);
  assert.equal(canAdmin('ADMIN'), true);
});
