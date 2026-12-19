/**
 * Read uncompressed ZIP entry names from the central directory without
 * letting a library rewrite `..` segments. Used as a zip-slip pre-check
 * before AdmZip materialises file bytes.
 */

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;

export function readRawZipEntryNames(buffer: Buffer): string[] {
  if (buffer.length < 22) {
    throw new Error('Not a ZIP archive.');
  }

  let eocd = -1;
  const min = Math.max(0, buffer.length - 22 - 0xffff);
  for (let i = buffer.length - 22; i >= min; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('Not a ZIP archive.');

  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  const names: string[] = [];
  let offset = cdOffset;
  const end = Math.min(buffer.length, cdOffset + cdSize);

  while (offset + 46 <= end) {
    if (buffer.readUInt32LE(offset) !== CD_SIG) break;
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const nameStart = offset + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buffer.length) break;
    names.push(buffer.subarray(nameStart, nameEnd).toString('utf8'));
    offset = nameEnd + extraLen + commentLen;
  }

  return names;
}
