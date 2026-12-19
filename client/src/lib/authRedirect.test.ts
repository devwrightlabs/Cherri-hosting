import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeInternalPath } from './authRedirect';

test('safeInternalPath keeps invite return paths and rejects open redirects', () => {
  assert.equal(safeInternalPath('/invites/abc123'), '/invites/abc123');
  assert.equal(safeInternalPath('%2Finvites%2Fabc123'), '/invites/abc123');
  assert.equal(safeInternalPath('https://evil.example'), null);
  assert.equal(safeInternalPath('//evil.example'), null);
  assert.equal(safeInternalPath('/\\evil'), null);
});
