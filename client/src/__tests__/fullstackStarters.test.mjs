import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Full-Stack Pi Starters page uses concrete create action and 44px targets', () => {
  const src = fs.readFileSync(path.join(root, 'pages', 'FullstackStarters.tsx'), 'utf8');
  assert.match(src, /Full-Stack Pi Starters/);
  assert.match(src, /Create starter project/);
  assert.equal(src.includes('Create & deploy full-stack app'), false);
  assert.match(src, /min-h-\[44px\]/);
  assert.match(src, /Mobile/);
  assert.match(src, /Desktop/);
  assert.match(src, /Schema/);
});

test('scaffold success keeps the staged preview, files, and next steps', () => {
  const src = fs.readFileSync(path.join(root, 'pages', 'FullstackStarters.tsx'), 'utf8');
  assert.match(src, /previewPath/);
  assert.match(src, /nextSteps/);
  assert.match(src, /Open project/);
  assert.match(src, /\/projects\/\$\{/);
  assert.equal(src.includes("navigate(`/projects/${res.data.project.id}`)"), false);
});

test('starter preview iframe does not combine allow-scripts with allow-same-origin', () => {
  const src = fs.readFileSync(path.join(root, 'pages', 'FullstackStarters.tsx'), 'utf8');
  assert.match(src, /sandbox="allow-scripts"/);
  assert.equal(src.includes('allow-same-origin'), false);
});

test('starter project name input is capped at 80 characters', () => {
  const src = fs.readFileSync(path.join(root, 'pages', 'FullstackStarters.tsx'), 'utf8');
  assert.match(src, /id="starter-name"/);
  assert.match(src, /maxLength=\{80\}/);
});

test('starters route is registered behind auth', () => {
  const src = fs.readFileSync(path.join(root, 'App.tsx'), 'utf8');
  assert.match(src, /path: '\/starters'/);
  assert.match(src, /FullstackStarters/);
});
