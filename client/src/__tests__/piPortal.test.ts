import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hostedSiteUrl,
  hostedValidationKeyUrl,
  isPlausibleValidationKey,
} from '../lib/piPortal';

test('hosted URLs point at /hosted/:id/validation-key.txt', () => {
  assert.equal(
    hostedSiteUrl('https://cherri.example', 'abc'),
    'https://cherri.example/hosted/abc/',
  );
  assert.equal(
    hostedValidationKeyUrl('https://cherri.example/', 'abc'),
    'https://cherri.example/hosted/abc/validation-key.txt',
  );
});

test('client plausibility check matches the server token shape', () => {
  assert.equal(isPlausibleValidationKey('abcdefghijklmnopqrstuvwxyz012345'), true);
  assert.equal(isPlausibleValidationKey('short'), false);
});
