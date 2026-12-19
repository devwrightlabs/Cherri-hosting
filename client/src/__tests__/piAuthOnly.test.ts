import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('index.html loads the Pi SDK from sdk.minepi.com', () => {
  const html = fs.readFileSync(path.join(root, '..', 'index.html'), 'utf8');
  assert.match(html, /<script src="https:\/\/sdk\.minepi\.com\/pi-sdk\.js"><\/script>/);
});

test('Pi.init is called with version 2.0 and no sandbox flag', () => {
  const src = read('providers/PiSDKProvider.tsx');
  assert.match(src, /Pi!\.init\(\{ version: '2.0' \}\)/);
  assert.equal(src.includes('sandbox:'), false);
  assert.match(src, /Pi\.init\(\{ version: '2.0' \}\)/);
});

test('login keeps only the Pi accessToken and does not post uid or username', () => {
  const auth = read('providers/AuthProvider.tsx');
  const api = read('lib/api.ts');
  assert.match(auth, /authenticate\(\s*\['username'\]/);
  assert.match(auth, /const \{ accessToken \} = authResult/);
  assert.equal(auth.includes('piUser.username'), false);
  assert.match(api, /signIn: \(accessToken: string\)/);
  assert.match(api, /\{ accessToken \}/);
  assert.equal(api.includes('username'), false);
});

test('client has no email, password, Google, Gmail, or magic-link sign-in', () => {
  const files = [
    'providers/AuthProvider.tsx',
    'components/PiAuth.tsx',
    'pages/Landing.tsx',
    'lib/api.ts',
  ];
  const blob = files.map(read).join('\n').toLowerCase();
  for (const needle of ['type="password"', 'sign in with google', 'gmail', 'magic link', 'magic-link']) {
    assert.equal(blob.includes(needle), false, `found non-Pi auth: ${needle}`);
  }
});
