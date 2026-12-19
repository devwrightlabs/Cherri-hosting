import fs from 'node:fs';
import path from 'node:path';
import type { DeployFile } from '../../utils/deployFiles';

export function hostedSitesRoot(): string {
  return (
    process.env.HOSTED_SITES_DIR?.trim() ||
    path.join(process.cwd(), '.hosted-sites')
  );
}

export function publicAppUrl(): string {
  return (process.env.PUBLIC_APP_URL?.trim() || 'http://localhost:4000').replace(
    /\/$/,
    '',
  );
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned : 'site';
}

export function versionDir(projectId: string, versionNumber: number): string {
  return path.join(
    hostedSitesRoot(),
    safeSegment(projectId),
    `v${versionNumber}`,
  );
}

export function writeBundle(
  projectId: string,
  versionNumber: number,
  files: DeployFile[],
): { size: number; dir: string } {
  const dir = versionDir(projectId, versionNumber);
  fs.mkdirSync(dir, { recursive: true });
  let size = 0;
  for (const file of files) {
    const relative = file.path.replace(/^\/+/, '');
    if (!relative || relative.includes('..')) {
      throw new Error(`Refusing to write unsafe bundle path: ${file.path}`);
    }
    const dest = path.join(dir, relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, file.buffer);
    size += file.buffer.length;
  }
  return { size, dir };
}

export function localPreviewUrl(
  projectId: string,
  versionNumber: number,
  entryPath = 'index.html',
): string {
  const encodedEntry = entryPath
    .split('/')
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join('/');
  return `${publicAppUrl()}/hosted/${encodeURIComponent(projectId)}/v${versionNumber}/${encodedEntry}`;
}

export function resolveHostedFile(
  projectId: string,
  versionNumber: number,
  requestPath: string,
): string | null {
  const dir = versionDir(projectId, versionNumber);
  const relative = requestPath.replace(/^\/+/, '') || 'index.html';
  if (relative.includes('..')) return null;
  const dest = path.join(dir, relative);
  if (!dest.startsWith(dir)) return null;
  if (fs.existsSync(dest) && fs.statSync(dest).isFile()) return dest;
  const indexFallback = path.join(dir, 'index.html');
  if (fs.existsSync(indexFallback)) return indexFallback;
  return null;
}

export function readCurrentPointer(projectId: string): number | null {
  const pointer = path.join(hostedSitesRoot(), safeSegment(projectId), 'CURRENT');
  if (!fs.existsSync(pointer)) return null;
  const raw = fs.readFileSync(pointer, 'utf8').trim();
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function writeCurrentPointer(projectId: string, versionNumber: number): void {
  const dir = path.join(hostedSitesRoot(), safeSegment(projectId));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'CURRENT'), String(versionNumber));
}
