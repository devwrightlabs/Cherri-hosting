/**
 * Bounded unzip for the isolated build worker. A forged uncompressed size
 * or a zip bomb must be rejected without materialising the full payload.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'zlib';
import { crc32 } from 'zlib';
import AdmZip from 'adm-zip';
import fs from 'fs';
import path from 'path';

import { unzipArchive, zipSourceFiles, ArchiveRejectedError } from '../services/buildWorkerArchive';

function deflatedZip(name: string, data: Buffer): Buffer {
  const zip = new AdmZip();
  zip.addFile(name, data);
  return zip.toBuffer();
}

/** Patch local + central uncompressed size fields to a forged smaller value. */
function forgeUncompressedSize(zipBuf: Buffer, forgedSize: number): Buffer {
  const out = Buffer.from(zipBuf);
  for (let i = 0; i < out.length - 4; i++) {
    const sig = out.readUInt32LE(i);
    if (sig === 0x04034b50) {
      out.writeUInt32LE(forgedSize >>> 0, i + 22);
    } else if (sig === 0x02014b50) {
      out.writeUInt32LE(forgedSize >>> 0, i + 24);
    }
  }
  return out;
}

test('unzipArchive round-trips a normal source archive', () => {
  const packed = zipSourceFiles([
    { path: 'index.html', buffer: Buffer.from('<html></html>'), mimeType: 'text/html' },
  ]);
  const files = unzipArchive(packed, 1024);
  assert.equal(files.length, 1);
  assert.equal(files[0].path, 'index.html');
});

test('unzipArchive rejects a declared uncompressed size over the remaining budget', () => {
  const packed = deflatedZip('big.txt', Buffer.alloc(2048, 7));
  assert.throws(
    () => unzipArchive(packed, 512),
    (err: unknown) => err instanceof ArchiveRejectedError,
  );
});

test('unzipArchive rejects a zip bomb whose header under-reports uncompressed size', () => {
  const bomb = Buffer.alloc(64 * 1024, 0);
  const packed = deflatedZip('bomb.txt', bomb);
  const forged = forgeUncompressedSize(packed, 16);
  assert.throws(
    () => unzipArchive(forged, 1024),
    (err: unknown) => err instanceof ArchiveRejectedError,
  );
});

test('unzipArchive source never calls unbounded getData before the size check', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'services', 'buildWorkerArchive.ts'), 'utf8');
  assert.match(src, /maxOutputLength/);
  assert.match(src, /inflateRawSync/);
  assert.match(src, /entry\.header\.size/);
  assert.doesNotMatch(src, /entry\.getData\(\)/);
});

test('Dockerfile.build-worker installs a pinned bun on PATH', () => {
  const docker = fs.readFileSync(path.join(__dirname, '..', '..', 'Dockerfile.build-worker'), 'utf8');
  assert.match(docker, /bun@\$\{BUN_VERSION\}|bun@1\./);
  assert.match(docker, /BUN_VERSION=/);
});

test('inflateRawSync maxOutputLength aborts oversized output', () => {
  const compressed = zlib.deflateRawSync(Buffer.alloc(4096, 1));
  assert.throws(() => zlib.inflateRawSync(compressed, { maxOutputLength: 128 }));
  void crc32;
});
