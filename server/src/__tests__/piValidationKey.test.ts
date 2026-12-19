/**
 * validation-key.txt sanitization, storage contract, and text/plain serving.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseValidationKey,
  sanitizeValidationKey,
  isPlausibleValidationKey,
  VALIDATION_KEY_CONTENT_TYPE,
  VALIDATION_KEY_CACHE_CONTROL,
} from '../services/piValidationKey';
import { validationKeyWorkerResponse } from '../adapters/hostedSiteWorker';
import { PI_BROWSER_CSP } from '../middleware/piBrowserHeaders';

const SAMPLE_KEY = 'abcdefghijklmnopqrstuvwxyz012345';

test('sanitizeValidationKey strips BOM, quotes, and surrounding whitespace', () => {
  assert.equal(sanitizeValidationKey(`\uFEFF  "${SAMPLE_KEY}"\n`), SAMPLE_KEY);
  assert.equal(sanitizeValidationKey(`  ${SAMPLE_KEY}  `), SAMPLE_KEY);
});

test('parseValidationKey accepts a plausible Pi key and rejects junk', () => {
  const ok = parseValidationKey(SAMPLE_KEY);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.key, SAMPLE_KEY);

  assert.equal(parseValidationKey('').ok, false);
  assert.equal(parseValidationKey('too short').ok, false);
  assert.equal(parseValidationKey('https://develop.pi/not-a-key-value').ok, false);
  assert.equal(parseValidationKey('has spaces inside the token value here').ok, false);
  assert.equal(isPlausibleValidationKey(SAMPLE_KEY), true);
});

test('validation-key worker response is exact text/plain with no-store and no X-Frame-Options', () => {
  const res = validationKeyWorkerResponse(SAMPLE_KEY);
  assert.equal(res.status, 200);
  assert.equal(res.body, SAMPLE_KEY);
  assert.equal(res.headers['Content-Type'], VALIDATION_KEY_CONTENT_TYPE);
  assert.equal(res.headers['Cache-Control'], VALIDATION_KEY_CACHE_CONTROL);
  assert.equal(res.headers['X-Frame-Options'], undefined);
  assert.match(res.headers['Content-Security-Policy'], /https:\/\/sdk\.minepi\.com/);
  assert.equal(res.headers['Content-Security-Policy'], PI_BROWSER_CSP);
});

test('missing validation key is a 404 plain-text response', () => {
  const res = validationKeyWorkerResponse(null);
  assert.equal(res.status, 404);
  assert.equal(res.headers['Content-Type'], VALIDATION_KEY_CONTENT_TYPE);
  assert.equal(res.headers['Cache-Control'], VALIDATION_KEY_CACHE_CONTROL);
});
