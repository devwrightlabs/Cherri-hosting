import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isAllowedLiveInspectUrl,
  previewFramingDecision,
} from '../lib/liveReadinessInspect';
import { LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN, livePreviewSandbox } from '../lib/piBrowserFramePresets';
import { MAX_ZIP_TOTAL_TEXT_BYTES, readZipBundle } from '../lib/zipBundle';

const workerUrl = new URL('../../../pages/_worker.js', import.meta.url);
const cherri = 'https://cherri-hosting-app.pages.dev';

function loadValidator() {
  const src = fs.readFileSync(fileURLToPath(workerUrl), 'utf8');
  const start = src.indexOf('const READINESS_INSPECT_ERROR');
  const end = src.indexOf('async function fetchReadinessTarget');
  assert.ok(start > 0 && end > start);
  const sandbox: { URL: typeof URL; out?: { validate: (raw: unknown) => { ok: boolean; origin?: string } } } = { URL };
  vm.runInNewContext(src.slice(start, end) + '\nout = { validate: validateReadinessInspectUrl };', sandbox);
  return sandbox.out!.validate;
}

test('readiness inspect allows only the exact MoveBox and ScopeLock workers.dev hosts', () => {
  const validate = loadValidator();
  for (const ok of [
    'https://movebox.devwrightlabs.workers.dev/',
    'https://scopelock.devwrightlabs.workers.dev/path',
    'https://gatherroom-app.pages.dev/',
  ]) {
    assert.equal(validate(ok).ok, true, ok);
    assert.equal(isAllowedLiveInspectUrl(ok), true, 'client ' + ok);
  }
  for (const bad of [
    'https://other.devwrightlabs.workers.dev/',
    'https://evil.workers.dev/',
    'https://movebox.devwrightlabs.workers.dev.evil.com/',
    'http://movebox.devwrightlabs.workers.dev/',
    'https://user:pass@movebox.devwrightlabs.workers.dev/',
    'https://movebox.devwrightlabs.workers.dev:8443/',
    'https://127.0.0.1/',
    'https://169.254.169.254/',
  ]) {
    assert.equal(validate(bad).ok, false, bad);
    assert.equal(isAllowedLiveInspectUrl(bad), false, 'client ' + bad);
  }
});

test('readiness inspect endpoint rejects other workers.dev hosts without fetching', async () => {
  const worker = (await import(workerUrl.href)).default as { fetch: (req: Request, env: unknown) => Promise<Response> };
  const res = await worker.fetch(
    new Request('https://cherri.test/api/readiness/inspect?url=' + encodeURIComponent('https://other.devwrightlabs.workers.dev/')),
    {},
  );
  assert.equal(res.status, 400);
});

test('preview framing treats PiNet frame-ancestors and X-Frame-Options as blocked for Cherri', () => {
  const blockedCsp = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: "default-src 'self'; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com https://sandbox.minepi.com",
    xFrameOptions: null,
  });
  assert.equal(blockedCsp.framing, 'blocked');

  const blockedMovebox = previewFramingDecision({
    targetUrl: 'https://movebox.devwrightlabs.workers.dev/',
    embedderOrigin: cherri,
    csp: "frame-ancestors 'self' https://*.pinet.com",
    xFrameOptions: null,
  });
  assert.equal(blockedMovebox.framing, 'blocked');

  const deny = previewFramingDecision({
    targetUrl: 'https://scopelock.devwrightlabs.workers.dev/',
    embedderOrigin: cherri,
    csp: null,
    xFrameOptions: 'DENY',
  });
  assert.equal(deny.framing, 'blocked');

  const sameOrigin = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: null,
    xFrameOptions: 'SAMEORIGIN',
  });
  assert.equal(sameOrigin.framing, 'blocked');
});

test('preview framing allows targets that permit Cherri, and frame-ancestors overrides X-Frame-Options', () => {
  const open = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: "default-src 'self'",
    xFrameOptions: null,
  });
  assert.equal(open.framing, 'allowed');

  const wildcard = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: 'frame-ancestors *',
    xFrameOptions: 'DENY',
  });
  assert.equal(wildcard.framing, 'allowed');

  const named = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: 'frame-ancestors https://cherri-hosting-app.pages.dev https://*.pinet.com',
    xFrameOptions: null,
  });
  assert.equal(named.framing, 'allowed');

  const pagesWildcard = previewFramingDecision({
    targetUrl: 'https://gatherroom-app.pages.dev/',
    embedderOrigin: cherri,
    csp: 'frame-ancestors https://*.pages.dev',
    xFrameOptions: null,
  });
  assert.equal(pagesWildcard.framing, 'allowed');

  assert.equal(
    livePreviewSandbox('https://gatherroom-app.pages.dev/', cherri),
    LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN,
  );
  assert.match(LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN, /allow-same-origin/);
});

test('live preview always offers Open in new tab and does not change other apps', () => {
  const sim = readFileSync(new URL('../components/deploy/PiBrowserFrameSimulator.tsx', import.meta.url), 'utf8');
  assert.match(sim, /Open in new tab/);
  assert.match(sim, /\/api\/readiness\/inspect/);
  assert.match(sim, /live-preview-open-tab/);
  assert.match(sim, /data-testid="live-preview-blocked"/);
});

test('ZIP reader caps total decompressed text across entries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cherri-zip-total-'));
  const chunk = 3 * 1024 * 1024;
  execFileSync('python3', ['-c', [
    'import zipfile',
    'z = zipfile.ZipFile("many.zip", "w", zipfile.ZIP_DEFLATED)',
    'payload = b"a" * ' + String(chunk),
    'z.writestr("a.html", b"<p>" + payload + b"</p>")',
    'z.writestr("b.html", b"<p>" + payload + b"</p>")',
    'z.writestr("c.html", b"<p>" + payload + b"</p>")',
    'z.close()',
  ].join('\n')], { cwd: dir });
  const buf = readFileSync(join(dir, 'many.zip'));
  const entries = await readZipBundle(
    buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
    4 * 1024 * 1024,
  );
  const kept = entries.filter((e) => typeof e.text === 'string');
  const dropped = entries.filter((e) => typeof e.text !== 'string');
  const total = kept.reduce((sum, e) => sum + (e.text?.length ?? 0), 0);
  assert.equal(entries.length, 3);
  assert.ok(total <= MAX_ZIP_TOTAL_TEXT_BYTES, 'kept text ' + total);
  assert.ok(dropped.length >= 1, 'later entries should drop text once the total cap is reached');
  assert.deepEqual(entries.map((e) => e.path).sort(), ['a.html', 'b.html', 'c.html']);
});
