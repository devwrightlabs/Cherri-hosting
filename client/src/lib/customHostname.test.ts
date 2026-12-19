import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeHostnameInput, validateHostnameInput } from './customHostname';

test('accepts a normal customer hostname', () => {
  assert.equal(validateHostnameInput('app.yourdomain.com'), null);
  assert.equal(normalizeHostnameInput(' HTTPS://App.YourDomain.com/path '), 'app.yourdomain.com');
});

test('rejects wildcards, IPs, localhost, and reserved Cherri domains', () => {
  assert.ok(validateHostnameInput('*.yourdomain.com'));
  assert.ok(validateHostnameInput('1.2.3.4'));
  assert.ok(validateHostnameInput('localhost'));
  assert.ok(validateHostnameInput('app.cherri.hosting'));
  assert.ok(validateHostnameInput('mysite.pi'));
});
