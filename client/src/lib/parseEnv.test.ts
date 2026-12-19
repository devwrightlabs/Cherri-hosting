import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEnvFile, looksLikeSecretKey } from './parseEnv';

test('parseEnvFile reads KEY=VALUE lines, comments, export, and quotes', () => {
  const { entries, errors } = parseEnvFile(`
# comment
export API_URL=https://example.com
NAME="Cherri Hosting"
TOKEN='abc123'
EMPTY=
`);
  assert.deepEqual(errors, []);
  assert.deepEqual(entries, [
    { key: 'API_URL', value: 'https://example.com' },
    { key: 'NAME', value: 'Cherri Hosting' },
    { key: 'TOKEN', value: 'abc123' },
    { key: 'EMPTY', value: '' },
  ]);
});

test('parseEnvFile reports invalid keys and keeps valid lines', () => {
  const { entries, errors } = parseEnvFile('ok=nope\nGOOD_KEY=1\nnot a pair');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, 'GOOD_KEY');
  assert.equal(errors.length, 2);
});

test('looksLikeSecretKey flags credential-like names', () => {
  assert.equal(looksLikeSecretKey('DATABASE_URL'), false);
  assert.equal(looksLikeSecretKey('API_KEY'), true);
  assert.equal(looksLikeSecretKey('SESSION_SECRET'), true);
});
