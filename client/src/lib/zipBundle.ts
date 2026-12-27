/**
 * Minimal client-side ZIP reader for the Missing Asset Map.
 *
 * "Check files" can only see bare file names, so folder paths are lost. A
 * site zipped as one .zip keeps every folder path inside the archive, so
 * choosing that .zip with "Check files" preserves them. Uses the browser's
 * DecompressionStream('deflate-raw'); no dependency, no network.
 */

export interface ZipBundleEntry {
  path: string;
  size: number;
  text?: string;
}

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;
const MAX_ENTRIES = 5000;
/** Reject archives larger than this before reading or inflating them. */
export const MAX_ZIP_ARCHIVE_BYTES = 20 * 1024 * 1024;
/** Cap on decompressed HTML/CSS text kept from all entries in one archive. */
export const MAX_ZIP_TOTAL_TEXT_BYTES = 8 * 1024 * 1024;

export function isZipFileName(name: string): boolean {
  return /\.zip$/i.test(name);
}

export function zipArchiveTooLarge(byteLength: number): boolean {
  return byteLength > MAX_ZIP_ARCHIVE_BYTES;
}

/**
 * Inflate a deflate-raw entry, stopping as soon as the output passes maxBytes.
 * Returns null when the real output is over the limit, so a lying size field
 * cannot force the whole entry into memory.
 */
async function inflateRawLimited(bytes: Uint8Array, maxBytes: number): Promise<Uint8Array | null> {
  const ds = new DecompressionStream('deflate-raw');
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(ds).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch (err) {
    try { await reader.cancel(); } catch { /* already closed */ }
    throw err;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findEocd(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 0xffff);
  for (let i = view.byteLength - 22; i >= min; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

/**
 * List files in a ZIP. Text is read only for .html/.htm/.css entries at or
 * under maxTextBytes; other entries are listed by path only.
 */
export async function readZipBundle(
  buffer: ArrayBuffer,
  maxTextBytes: number,
  textFile: RegExp = /\.(html?|css)$/i,
): Promise<ZipBundleEntry[]> {
  if (zipArchiveTooLarge(buffer.byteLength)) {
    throw new Error('ZIP archive is larger than 20 MB');
  }
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const eocd = findEocd(view);
  if (eocd === -1) throw new Error('Not a ZIP file');
  const count = view.getUint16(eocd + 10, true);
  let offset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || offset === 0xffffffff) throw new Error('ZIP64 archives are not supported');
  const decoder = new TextDecoder('utf-8');
  const out: ZipBundleEntry[] = [];
  let totalTextBytes = 0;
  for (let i = 0; i < Math.min(count, MAX_ENTRIES); i++) {
    if (offset + 46 > view.byteLength || view.getUint32(offset, true) !== CEN_SIG) throw new Error('Damaged ZIP directory');
    const flags = view.getUint16(offset + 8, true);
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const rawName = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen)).replace(/\\/g, '/');
    offset += 46 + nameLen + extraLen + commentLen;
    if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/')) continue;
    if (flags & 0x1) throw new Error('Encrypted ZIP files are not supported');
    const entry: ZipBundleEntry = { path: rawName, size };
    if (textFile.test(rawName) && size <= maxTextBytes) {
      const remainingTotal = MAX_ZIP_TOTAL_TEXT_BYTES - totalTextBytes;
      if (remainingTotal <= 0) {
        // Earlier entries already used the archive-wide text budget.
        entry.size = Math.max(size, maxTextBytes + 1);
        out.push(entry);
        continue;
      }
      if (localOffset + 30 > view.byteLength || view.getUint32(localOffset, true) !== LOC_SIG) throw new Error('Damaged ZIP entry');
      const lName = view.getUint16(localOffset + 26, true);
      const lExtra = view.getUint16(localOffset + 28, true);
      const start = localOffset + 30 + lName + lExtra;
      const data = bytes.subarray(start, start + compressedSize);
      const entryLimit = Math.min(maxTextBytes, remainingTotal);
      let content: Uint8Array | null;
      if (method === 0) content = data.byteLength > entryLimit ? null : data;
      else if (method === 8) content = await inflateRawLimited(data, entryLimit);
      else throw new Error('Unsupported ZIP compression');
      if (content === null) {
        // Actual output exceeded the per-file or remaining total limit. Keep the listing, drop the text.
        entry.size = Math.max(size, entryLimit + 1);
      } else {
        entry.size = content.byteLength;
        if (content.byteLength <= entryLimit) {
          entry.text = decoder.decode(content);
          totalTextBytes += content.byteLength;
        }
      }
    }
    out.push(entry);
  }
  return out;
}
