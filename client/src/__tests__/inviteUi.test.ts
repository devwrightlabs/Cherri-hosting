import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(__dirname, '..', '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('TeamPanel keeps pending invites and exposes an admin copy-link tap target', () => {
  const src = read('src/components/project/TeamPanel.tsx');
  assert.match(src, /setInvites/);
  assert.match(src, /Pending invites/);
  assert.match(src, /Copy invite link/);
  assert.match(src, /\/invites\/\$\{/);
  assert.match(src, /min-h-\[44px\]/);
  assert.match(src, /min-w-\[44px\]/);
  assert.match(src, /admin && invites/);
});

test('Dashboard loads pending invites and offers a one-tap Accept CTA', () => {
  const src = read('src/pages/Dashboard.tsx');
  assert.match(src, /invitesApi[\s\S]*\.pending\(\)/);
  assert.match(src, /Pending invites/);
  assert.match(src, /Accept invite/);
  assert.match(src, /mx-auto/);
  assert.match(src, /Try again/);
});

test('logged-out invite links survive Pi sign-in', () => {
  const app = read('src/App.tsx');
  const invite = read('src/pages/InviteAccept.tsx');
  const guard = read('src/components/ProtectedRoute.tsx');
  const landing = read('src/pages/Landing.tsx');
  assert.match(app, /path: '\/invites\/:token',\s*element: <InviteAccept \/>/);
  assert.match(invite, /Sign in with Pi/);
  assert.match(guard, /redirect=/);
  assert.match(landing, /consumeAuthRedirect/);
});

test('overview mutation controls and project delete stay gated', () => {
  const detail = read('src/pages/ProjectDetail.tsx');
  const domains = read('src/components/dashboard/CustomHttpsDomains.tsx');
  const isolation = read('src/components/project/SecurityIsolationPanel.tsx');
  assert.match(detail, /canMutate=\{canAdmin/);
  assert.match(detail, /canScan=\{canAdmin/);
  assert.match(detail, /project\.isOwner === true/);
  assert.match(domains, /canMutate/);
  assert.match(isolation, /canScan/);
});
