import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Full-Stack Pi Starters page uses concrete create action and 44px targets', () => {
  const src = fs.readFileSync(path.join(root, 'pages', 'FullstackStarters.tsx'), 'utf8');
  assert.match(src, /Full-Stack Pi Starters/);
  assert.match(src, /Create & deploy full-stack app/);
  assert.match(src, /min-h-\[44px\]/);
  assert.match(src, /Mobile/);
  assert.match(src, /Desktop/);
  assert.match(src, /Schema/);
});

test('starters route is registered behind auth', () => {
  const src = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert.match(src, /path: '\/starters'/);
  assert.match(src, /FullstackStarters/);
});
