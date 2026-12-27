import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bundlePathForEntry,
  buildMissingAssetMap,
  isOversizedTextFile,
  skippedLargeFilesNotice,
} from '../lib/missingAssetMap';
import { livePreviewSandbox, LIVE_PREVIEW_SANDBOX_STRICT, LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN } from '../lib/piBrowserFramePresets';
import { readZipBundle } from '../lib/zipBundle';

const root = new URL('../../../', import.meta.url);

test('CSP copies allow framing only self, *.pages.dev and *.pinet.com, frame-ancestors unchanged', () => {
  const files = [
    'client/public/_headers',
    'workers/public/_headers',
    'pages/_worker.js',
    'client/nginx.conf',
    'workers/src/securityHeaders.ts',
    'workers/edge-router/src/securityHeaders.ts',
  ];
  for (const f of files) {
    const text = readFileSync(new URL(f, root), 'utf8');
    const hits = text.match(/frame-src 'self' https:\/\/\*\.pages\.dev https:\/\/\*\.pinet\.com/g) ?? [];
    assert.ok(hits.length >= 1, f + ' missing narrow frame-src');
    assert.match(text, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com https:\/\/sandbox\.minepi\.com/, f);
    for (const m of (text.match(/frame-src[^;"\n]*/g) ?? [])) {
      assert.equal(m.trim(), "frame-src 'self' https://*.pages.dev https://*.pinet.com https://movebox.devwrightlabs.workers.dev https://scopelock.devwrightlabs.workers.dev", f + ' frame-src must stay narrow');
    }
  }
  const nginx = readFileSync(new URL('client/nginx.conf', root), 'utf8');
  assert.equal((nginx.match(/frame-src 'self' https:\/\/\*\.pages\.dev https:\/\/\*\.pinet\.com/g) ?? []).length, 4);
});

test('live preview sandbox relaxes only for distinct trusted origins', () => {
  const parent = 'https://cherri-hosting-app.pages.dev';
  assert.equal(livePreviewSandbox('https://demo.pages.dev/', parent), LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN);
  assert.equal(livePreviewSandbox('https://myapp.pinet.com/app', parent), LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN);
  // Same origin as Cherri: never allow-scripts + allow-same-origin.
  assert.equal(livePreviewSandbox('https://cherri-hosting-app.pages.dev/deploy', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('https://cherri.pinet.com/', 'https://cherri.pinet.com'), LIVE_PREVIEW_SANDBOX_STRICT);
  // Untrusted or unknown parent stays strict.
  assert.equal(livePreviewSandbox('https://example.com/', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('https://pages.dev/', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('http://demo.pages.dev/', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('not a url', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('https://demo.pages.dev/', null), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(LIVE_PREVIEW_SANDBOX_STRICT.includes('allow-same-origin'), false);
});

test('simulator keeps srcDoc sandbox without scripts and no longer blames the site alone', () => {
  const src = readFileSync(new URL('../components/deploy/PiBrowserFrameSimulator.tsx', import.meta.url), 'utf8');
  assert.match(src, /srcDoc=\{srcDoc\}\s+sandbox="allow-same-origin"/);
  assert.match(src, /livePreviewSandbox\(liveUrl/);
  assert.doesNotMatch(src, /that site blocks embedding/);
});

test('asset map keeps folder paths from explicit drop paths and folder picker paths', () => {
  const file = (name: string, rel?: string) => {
    const f = new File([''], name) as File & { webkitRelativePath?: string };
    if (rel) Object.defineProperty(f, 'webkitRelativePath', { value: rel });
    return f;
  };
  assert.equal(bundlePathForEntry({ file: file('style.css'), path: 'site/css/style.css' }), 'site/css/style.css');
  assert.equal(bundlePathForEntry({ file: file('style.css', 'site/css/style.css') }), 'site/css/style.css');
  assert.equal(bundlePathForEntry({ file: file('style.css') }), 'style.css');
});

test('asset map reports HTML/CSS files over 2 MB as skipped', () => {
  assert.equal(isOversizedTextFile('site/index.html', 2 * 1024 * 1024 + 1), true);
  assert.equal(isOversizedTextFile('site/index.html', 1024), false);
  assert.equal(isOversizedTextFile('site/video.mp4', 9 * 1024 * 1024), false);
  assert.match(skippedLargeFilesNotice(['site/index.html']), /1 HTML\/CSS file over 2 MB was skipped.*site\/index\.html/);
  assert.equal(skippedLargeFilesNotice([]), '');
  const map = readFileSync(new URL('../components/deploy/MissingAssetMap.tsx', import.meta.url), 'utf8');
  assert.match(map, /missing-asset-skipped/);
  assert.match(map, /readZipBundle/);
});

test('Check files: a site ZIP keeps folder paths so nested links resolve', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cherri-zip-'));
  mkdirSync(join(dir, 'site/css'), { recursive: true });
  mkdirSync(join(dir, 'site/img'), { recursive: true });
  writeFileSync(join(dir, 'site/index.html'), '<link rel="stylesheet" href="css/style.css"><img src="img/logo.png"><img src="img/missing.png">');
  writeFileSync(join(dir, 'site/css/style.css'), 'body{background:url(../img/logo.png)}');
  writeFileSync(join(dir, 'site/img/logo.png'), 'png');
  writeFileSync(join(dir, 'site/stored.html'), '<p>stored</p>');
  execFileSync('python3', ['-c', 'import zipfile,os; z=zipfile.ZipFile("bundle.zip","w",zipfile.ZIP_DEFLATED); [z.write(os.path.join(r,f)) for r,_,fs in os.walk("site") for f in fs]; z.close()'], { cwd: dir });
  execFileSync('python3', ['-c', 'import zipfile; z=zipfile.ZipFile("stored.zip","w",zipfile.ZIP_STORED); z.write("site/stored.html"); z.close()'], { cwd: dir });
  const buf = readFileSync(join(dir, 'bundle.zip'));
  const entries = await readZipBundle(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), 2 * 1024 * 1024);
  const paths = entries.map((e) => e.path).sort();
  assert.deepEqual(paths, ['site/css/style.css', 'site/img/logo.png', 'site/index.html', 'site/stored.html']);
  const report = buildMissingAssetMap(entries.map((e) => ({ path: e.path, content: e.text })));
  assert.equal(report.findings.length, 1);
  assert.equal(report.findings[0].reference, 'img/missing.png');
  const stored = readFileSync(join(dir, 'stored.zip'));
  const storedEntries = await readZipBundle(stored.buffer.slice(stored.byteOffset, stored.byteOffset + stored.byteLength), 2 * 1024 * 1024);
  assert.equal(storedEntries[0].text, '<p>stored</p>');
});

test('Cherri preview deployments keep the restricted sandbox', () => {
  const parent = 'https://cherri-hosting-app.pages.dev';
  assert.equal(livePreviewSandbox('https://6f5132c8.cherri-hosting-app.pages.dev/', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(livePreviewSandbox('https://main.cherri-hosting-app.pages.dev/deploy', parent), LIVE_PREVIEW_SANDBOX_STRICT);
  assert.equal(
    livePreviewSandbox('https://cherri-hosting-app.pages.dev/', 'https://6f5132c8.cherri-hosting-app.pages.dev'),
    LIVE_PREVIEW_SANDBOX_STRICT,
  );
  assert.equal(livePreviewSandbox('https://gatherroom-app.pages.dev/', parent), LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN);
});

test('exact MoveBox and ScopeLock workers.dev hosts are previewable without a workers.dev wildcard', async () => {
  const { isAllowedLiveInspectUrl } = await import('../lib/liveReadinessInspect');
  const parent = 'https://cherri-hosting-app.pages.dev';
  assert.equal(isAllowedLiveInspectUrl('https://movebox.devwrightlabs.workers.dev/'), true);
  assert.equal(isAllowedLiveInspectUrl('https://scopelock.devwrightlabs.workers.dev/'), true);
  assert.equal(isAllowedLiveInspectUrl('https://other.devwrightlabs.workers.dev/'), false);
  assert.equal(isAllowedLiveInspectUrl('https://evil.workers.dev/'), false);
  assert.equal(livePreviewSandbox('https://movebox.devwrightlabs.workers.dev/', parent), LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN);
  assert.equal(livePreviewSandbox('https://scopelock.devwrightlabs.workers.dev/', parent), LIVE_PREVIEW_SANDBOX_CROSS_ORIGIN);
  assert.equal(livePreviewSandbox('https://other.devwrightlabs.workers.dev/', parent), LIVE_PREVIEW_SANDBOX_STRICT);
});

test('ZIP archive cap rejects oversized archives and stops decompression at the output limit', async () => {
  const { MAX_ZIP_ARCHIVE_BYTES, zipArchiveTooLarge } = await import('../lib/zipBundle');
  assert.equal(zipArchiveTooLarge(MAX_ZIP_ARCHIVE_BYTES), false);
  assert.equal(zipArchiveTooLarge(MAX_ZIP_ARCHIVE_BYTES + 1), true);
  await assert.rejects(
    () => readZipBundle(new ArrayBuffer(MAX_ZIP_ARCHIVE_BYTES + 1), 2 * 1024 * 1024),
    /larger than 20 MB/,
  );

  const dir = mkdtempSync(join(tmpdir(), 'cherri-zip-bomb-'));
  execFileSync('python3', ['-c', [
    'import zipfile, struct',
    'payload = b"<p>" + (b"a" * (64 * 1024)) + b"</p>"',
    'z = zipfile.ZipFile("bomb.zip", "w", zipfile.ZIP_DEFLATED)',
    'z.writestr("index.html", payload)',
    'z.close()',
    'data = bytearray(open("bomb.zip","rb").read())',
    'i = data.find(b"PK\\x01\\x02")',
    'struct.pack_into("<I", data, i + 24, 12)',
    'open("bomb.zip","wb").write(data)',
  ].join("\n")], { cwd: dir });
  const buf = readFileSync(join(dir, 'bomb.zip'));
  const entries = await readZipBundle(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), 1024);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, 'index.html');
  assert.equal(entries[0].text, undefined);
  assert.ok(entries[0].size > 1024);
});
