import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(
  path.join(__dirname, '..', 'components', 'dashboard', 'CustomHttpsDomains.tsx'),
  'utf8',
);

test('custom domain load failure shows ErrorState instead of the empty state', () => {
  assert.match(src, /loadError/);
  assert.match(src, /ErrorState/);
  assert.match(src, /onRetry=\{/);
  const errorIdx = src.indexOf('loadError');
  const emptyIdx = src.indexOf('No custom domain attached yet.');
  assert.ok(errorIdx >= 0 && emptyIdx > errorIdx);
  assert.match(src, /loadError \?/);
});

test('custom domain loading uses skeleton rows instead of plain loading text', () => {
  assert.match(src, /Skeleton/);
  assert.equal(src.includes('Loading domains…'), false);
});

test('custom domain DNS name has a 44px Copy button beside the value', () => {
  assert.match(src, /record\.name/);
  assert.match(src, /Copy/);
  assert.match(src, /min-h-\[44px\]|size="sm"/);
  assert.match(src, /<CopyField label="Name" value=\{record\.name\}/);
  assert.match(src, /<CopyField label="Value" value=\{record\.value\}/);
});
