/**
 * Zip source and build output across the API ↔ worker boundary.
 * Paths are relative. Secret filenames and traversal segments are dropped
 * on both the way in and the way out.
 */

import AdmZip from 'adm-zip';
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
    const data = entry.getData();
    total += data.length;
    if (out.length + 1 > MAX_ARCHIVE_FILES) {
      throw new ArchiveRejectedError(`Archive has more than ${MAX_ARCHIVE_FILES} files.`);
    }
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
