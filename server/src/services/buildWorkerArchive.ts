/**
 * Zip source and build output across the API ↔ worker boundary.
 * Paths are relative. Secret filenames and traversal segments are dropped
 * on both the way in and the way out.
 */

import AdmZip from 'adm-zip';
import zlib from 'zlib';
import { DeployFile, getMimeType, shouldIgnoreFile } from '../utils/deployFiles';
import { DEFAULT_MAX_SOURCE_BYTES } from './buildWorkerConfig';

const MAX_ARCHIVE_FILES = 10_000;

export class ArchiveRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveRejectedError';
  }
}

function safeRelativePath(raw: string): string | null {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || rel.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return null;
  }
  if (shouldIgnoreFile(rel)) return null;
  return rel;
}

function inflateEntryBounded(
  entry: { header: { method?: number; size?: number }; getCompressedData: () => Buffer },
  remaining: number,
): Buffer {
  const declared = Number(entry.header.size ?? 0);
  if (!Number.isFinite(declared) || declared < 0 || declared > remaining) {
    throw new ArchiveRejectedError('Uncompressed archive exceeds the build worker size limit.');
  }

  const compressed = entry.getCompressedData();
  const method = entry.header.method ?? 8;
  let data: Buffer;
  try {
    if (method === 0) {
      data = compressed;
    } else if (method === 8) {
      data = zlib.inflateRawSync(compressed, { maxOutputLength: remaining });
    } else {
      throw new ArchiveRejectedError('Archive uses an unsupported compression method.');
    }
  } catch (err) {
    if (err instanceof ArchiveRejectedError) throw err;
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new ArchiveRejectedError('Uncompressed archive exceeds the build worker size limit.');
    }
    throw new ArchiveRejectedError('Build payload is not a readable zip archive.');
  }

  if (data.length > remaining) {
    throw new ArchiveRejectedError('Uncompressed archive exceeds the build worker size limit.');
  }
  return data;
}

/** Pack upload files for the worker. Secret files and unsafe paths are omitted. */
export function zipSourceFiles(files: DeployFile[]): Buffer {
  const zip = new AdmZip();
  for (const file of files) {
    const rel = safeRelativePath(file.path);
    if (!rel) continue;
    zip.addFile(rel, file.buffer);
  }
  return zip.toBuffer();
}

/** Unpack a worker archive. Throws ArchiveRejectedError on bombs, slips, or empty input. */
export function unzipArchive(buffer: Buffer, maxBytes: number = DEFAULT_MAX_SOURCE_BYTES): DeployFile[] {
  let zip: AdmZip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw new ArchiveRejectedError('Build payload is not a readable zip archive.');
  }
  const out: DeployFile[] = [];
  let total = 0;
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    const rel = safeRelativePath(entry.entryName);
    if (!rel) continue;
    if (out.length + 1 > MAX_ARCHIVE_FILES) {
      throw new ArchiveRejectedError(`Archive has more than ${MAX_ARCHIVE_FILES} files.`);
    }
    const remaining = maxBytes - total;
    const data = inflateEntryBounded(entry, remaining);
    total += data.length;
    if (total > maxBytes) {
      throw new ArchiveRejectedError('Uncompressed archive exceeds the build worker size limit.');
    }
    out.push({ buffer: data, path: rel, mimeType: getMimeType(rel) });
  }
  if (out.length === 0) {
    throw new ArchiveRejectedError('Archive has no buildable files.');
  }
  return out;
}
