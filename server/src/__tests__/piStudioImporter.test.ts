/**
 * Pi App Studio export importer: ZIP-slip / size-bomb guards, HTML auto-injection
 * (SDK v2, stripping sandbox:true, CSP _headers), validation-key scaffolding,
 * and the structured Auto-Fix Diff Summary.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import AdmZip from 'adm-zip';
import {
  extractPiStudioZip,
  autoFixPiStudioExport,
  PI_BROWSER_CSP,
  PI_SDK_SCRIPT_SRC,
  ZipSlipError,
  ZipBombError,
} from '../services/importer/piStudioImporter';
import type { DeployFile } from '../utils/deployFiles';

function zipFrom(entries: Record<string, string | Buffer>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    zip.addFile(name, Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8'));
  }
  return zip.toBuffer();
}

/** Build a stored (uncompressed) ZIP with exact entry names, including `..`. */
function rawZipWithNames(entries: Array<{ name: string; content: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.content, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(0, 8); // stored
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(0, 14); // crc left 0; extractor uses declared size, not crc
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const localFull = Buffer.concat([local, name, data]);
    locals.push(localFull);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([central, name]));
    offset += localFull.length;
  }
  const localBuf = Buffer.concat(locals);
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localBuf.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localBuf, centralBuf, eocd]);
}

function file(path: string, content: string, mimeType = 'text/html'): DeployFile {
  return { path, buffer: Buffer.from(content, 'utf8'), mimeType };
}

function textOf(files: DeployFile[], path: string): string {
  const found = files.find((f) => f.path === path);
  assert.ok(found, `expected ${path} in bundle`);
  return found!.buffer.toString('utf8');
}

test('extractPiStudioZip rejects zip-slip paths that escape the archive root', () => {
  const buf = rawZipWithNames([
    { name: 'index.html', content: '<html><head></head><body>ok</body></html>' },
    { name: '../escape.html', content: '<html>pwned</html>' },
  ]);
  assert.throws(() => extractPiStudioZip(buf), (err: unknown) => err instanceof ZipSlipError);
});

test('extractPiStudioZip rejects nested zip-slip segments', () => {
  const buf = rawZipWithNames([
    { name: 'index.html', content: '<html><head></head><body>ok</body></html>' },
    { name: 'assets/../../secret.txt', content: 'nope' },
  ]);
  assert.throws(() => extractPiStudioZip(buf), (err: unknown) => err instanceof ZipSlipError);
});

test('extractPiStudioZip rejects archives that exceed the uncompressed size ceiling', () => {
  const buf = zipFrom({
    'index.html': '<html><head></head><body>ok</body></html>',
    'big.bin': Buffer.alloc(64, 1),
  });
  assert.throws(
    () => extractPiStudioZip(buf, { maxUncompressedBytes: 32, maxFiles: 100 }),
    (err: unknown) => err instanceof ZipBombError,
  );
});

test('extractPiStudioZip rejects archives that exceed the file-count ceiling', () => {
  const buf = zipFrom({
    'a.html': 'a',
    'b.html': 'b',
    'c.html': 'c',
  });
  assert.throws(
    () => extractPiStudioZip(buf, { maxUncompressedBytes: 1024 * 1024, maxFiles: 2 }),
    (err: unknown) => err instanceof ZipBombError,
  );
});

test('extractPiStudioZip returns cleaned relative files for a safe archive', () => {
  const buf = zipFrom({
    'studio-export/index.html': '<html><head></head><body>hi</body></html>',
    'studio-export/app.js': 'console.log(1)',
  });
  const files = extractPiStudioZip(buf);
  const paths = files.map((f) => f.path).sort();
  assert.deepEqual(paths, ['app.js', 'index.html']);
});

test('autoFix injects the Pi SDK script into <head> when missing', () => {
  const result = autoFixPiStudioExport([
    file('index.html', '<html><head><title>App</title></head><body></body></html>'),
  ]);
  const html = textOf(result.files, 'index.html');
  assert.match(html, new RegExp(`<script src="${PI_SDK_SCRIPT_SRC.replace(/\./g, '\\.')}"></script>`));
  assert.match(html, /Pi\.init\(\{\s*version:\s*"2\.0"\s*\}\)/);
  assert.equal(html.includes('sandbox'), false);
  const sdkFix = result.summary.fixes.find((f) => f.id === 'pi-sdk-script');
  assert.ok(sdkFix);
  assert.equal(sdkFix!.applied, true);
});

test('autoFix does not duplicate the Pi SDK script when it is already present', () => {
  const htmlIn =
    `<html><head><script src="${PI_SDK_SCRIPT_SRC}"></script>` +
    `<script>Pi.init({ version: "2.0" });</script></head><body></body></html>`;
  const result = autoFixPiStudioExport([file('index.html', htmlIn)]);
  const html = textOf(result.files, 'index.html');
  const matches = html.match(/sdk\.minepi\.com\/pi-sdk\.js/g) ?? [];
  assert.equal(matches.length, 1);
  const sdkCheck = result.summary.checks.find((c) => c.id === 'pi-sdk-script');
  assert.equal(sdkCheck?.passed, true);
});

test('autoFix strips hardcoded sandbox:true from Pi.init and keeps version 2.0', () => {
  const htmlIn =
    `<html><head><script src="${PI_SDK_SCRIPT_SRC}"></script>` +
    `<script>Pi.init({ version: "2.0", sandbox: true });</script></head><body></body></html>`;
  const result = autoFixPiStudioExport([file('index.html', htmlIn)]);
  const html = textOf(result.files, 'index.html');
  assert.match(html, /Pi\.init\(\{\s*version:\s*"2\.0"\s*\}\)/);
  assert.equal(/sandbox\s*:\s*true/.test(html), false);
  const fix = result.summary.fixes.find((f) => f.id === 'strip-sandbox-true');
  assert.ok(fix);
  assert.equal(fix!.applied, true);
});

test('autoFix strips sandbox:true even when it appears before version', () => {
  const js = 'Pi.init({ sandbox: true, version: "2.0" });';
  const result = autoFixPiStudioExport([
    file('index.html', `<html><head><script src="${PI_SDK_SCRIPT_SRC}"></script></head><body></body></html>`),
    file('app.js', js, 'application/javascript'),
  ]);
  const out = textOf(result.files, 'app.js');
  assert.equal(/sandbox\s*:\s*true/.test(out), false);
  assert.match(out, /Pi\.init\(/);
});

test('autoFix writes Pi Browser _headers with CSP and without X-Frame-Options', () => {
  const result = autoFixPiStudioExport([
    file('index.html', '<html><head></head><body></body></html>'),
  ]);
  const headers = textOf(result.files, '_headers');
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /script-src[^;]*https:\/\/sdk\.minepi\.com/);
  assert.match(headers, /connect-src 'self' https:\/\/socialchain\.app/);
  assert.match(headers, /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/);
  assert.equal(/X-Frame-Options/i.test(headers), false);
  assert.equal(headers.includes(PI_BROWSER_CSP), true);
});

test('autoFix strips X-Frame-Options from an existing _headers file', () => {
  const result = autoFixPiStudioExport([
    file('index.html', '<html><head></head><body></body></html>'),
    file('_headers', '/*\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff\n', 'text/plain'),
  ]);
  const headers = textOf(result.files, '_headers');
  assert.equal(/X-Frame-Options/i.test(headers), false);
  assert.match(headers, /Content-Security-Policy:/);
  const fix = result.summary.fixes.find((f) => f.id === 'csp-headers');
  assert.equal(fix?.applied, true);
});

test('autoFix preserves an existing validation-key.txt', () => {
  const key = 'abcdefghijklmnopqrstuvwxyz012345';
  const result = autoFixPiStudioExport(
    [
      file('index.html', '<html><head></head><body></body></html>'),
      file('validation-key.txt', key, 'text/plain'),
    ],
    { validationKey: 'ffffffffffffffffffffffffffffffff' },
  );
  assert.equal(textOf(result.files, 'validation-key.txt'), key);
  const check = result.summary.checks.find((c) => c.id === 'validation-key');
  assert.equal(check?.passed, true);
});

test('autoFix scaffolds validation-key.txt when the project has a configured key', () => {
  const key = 'abcdefghijklmnopqrstuvwxyz012345';
  const result = autoFixPiStudioExport(
    [file('index.html', '<html><head></head><body></body></html>')],
    { validationKey: key },
  );
  assert.equal(textOf(result.files, 'validation-key.txt'), key);
  const fix = result.summary.fixes.find((f) => f.id === 'validation-key');
  assert.equal(fix?.applied, true);
});

test('autoFix summary lists every check and every applied fix', () => {
  const result = autoFixPiStudioExport([
    file(
      'index.html',
      '<html><head><script>Pi.init({ version: "2.0", sandbox: true });</script></head><body></body></html>',
    ),
  ]);
  assert.ok(Array.isArray(result.summary.checks));
  assert.ok(Array.isArray(result.summary.fixes));
  assert.ok(result.summary.checks.length >= 4);
  assert.ok(result.summary.fixes.some((f) => f.applied));
  for (const check of result.summary.checks) {
    assert.equal(typeof check.id, 'string');
    assert.equal(typeof check.passed, 'boolean');
    assert.equal(typeof check.detail, 'string');
  }
  for (const fix of result.summary.fixes) {
    assert.equal(typeof fix.id, 'string');
    assert.equal(typeof fix.applied, 'boolean');
    assert.equal(typeof fix.detail, 'string');
  }
});
