import { test } from 'node:test';
import assert from 'node:assert/strict';
import { injectPiSdkIntoHtml } from '../utils/deployFiles';

test('injected Pi.init uses version 2.0 and omits the sandbox flag', () => {
  const html = injectPiSdkIntoHtml('<html><head></head><body></body></html>', true);
  assert.match(html, /Pi\.init\(\{ version: "2.0" \}\)/);
  assert.equal(html.includes('sandbox'), false);
});
