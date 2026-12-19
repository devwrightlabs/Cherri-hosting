/**
 * Live + stored bundle inspection for the readiness scorecard.
 *
 * Prefer a real fetch of the deployed HTTPS site (HTML, _headers,
 * validation-key.txt). If the gateway cannot be reached, fall back to the
 * last imported bundle scan stored on the project. Never invent a pass.
 */

import axios from 'axios';
import { scanPiStudioBundle, type BundleScan } from '../importer/piStudioImporter';
import type { DeployFile } from '../../utils/deployFiles';

export function parseStoredBundleScan(raw: string | null): BundleScan | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as BundleScan;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      sdkV2Present: Boolean(parsed.sdkV2Present),
      appStudioAuthActive: Boolean(parsed.appStudioAuthActive),
      cspValid: Boolean(parsed.cspValid),
      hasXFrameOptions: Boolean(parsed.hasXFrameOptions),
      validationKeyServed: Boolean(parsed.validationKeyServed),
    };
  } catch {
    return null;
  }
}

const EMPTY_SCAN: BundleScan = {
  sdkV2Present: false,
  appStudioAuthActive: false,
  cspValid: false,
  hasXFrameOptions: false,
  validationKeyServed: false,
};

async function fetchText(url: string): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, unknown> }> {
  try {
    const res = await axios.get<string>(url, {
      timeout: 8000,
      responseType: 'text',
      maxRedirects: 5,
      validateStatus: () => true,
      headers: { Accept: '*/*' },
    });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      text: typeof res.data === 'string' ? res.data : String(res.data ?? ''),
      headers: res.headers as Record<string, unknown>,
    };
  } catch {
    return { ok: false, status: 0, text: '', headers: {} };
  }
}

function siteRoot(liveUrl: string): string {
  try {
    const u = new URL(liveUrl);
    const path = u.pathname.replace(/\/[^/]*$/, '/');
    return `${u.origin}${path}`;
  } catch {
    return liveUrl;
  }
}

export async function scanLiveDeployment(liveUrl: string | null): Promise<{
  httpsLive: boolean;
  scan: BundleScan | null;
}> {
  if (!liveUrl || !/^https:\/\//i.test(liveUrl)) {
    return { httpsLive: false, scan: null };
  }
  const root = siteRoot(liveUrl);
  const [html, headersFile, validation, headersHttp] = await Promise.all([
    fetchText(liveUrl),
    fetchText(new URL('_headers', root).toString()),
    fetchText(new URL('validation-key.txt', root).toString()),
    fetchText(liveUrl),
  ]);

  if (!html.ok && html.status === 0) {
    return { httpsLive: false, scan: null };
  }

  const files: DeployFile[] = [];
  if (html.ok) {
    files.push({ path: 'index.html', buffer: Buffer.from(html.text, 'utf8'), mimeType: 'text/html' });
  }
  if (headersFile.ok) {
    files.push({ path: '_headers', buffer: Buffer.from(headersFile.text, 'utf8'), mimeType: 'text/plain' });
  }
  if (validation.ok && validation.text.trim()) {
    files.push({
      path: 'validation-key.txt',
      buffer: Buffer.from(validation.text, 'utf8'),
      mimeType: 'text/plain',
    });
  }

  const scan = files.length > 0 ? scanPiStudioBundle(files) : { ...EMPTY_SCAN };
  const httpXfo = headersHttp.headers['x-frame-options'];
  if (typeof httpXfo === 'string' && httpXfo.length > 0) {
    scan.hasXFrameOptions = true;
  }
  const cspHeader = headersHttp.headers['content-security-policy'];
  if (typeof cspHeader === 'string' && cspHeader.length > 0) {
    const fake: DeployFile[] = [
      ...files.filter((f) => f.path !== '_headers'),
      {
        path: '_headers',
        buffer: Buffer.from(`/*\n  Content-Security-Policy: ${cspHeader}\n`, 'utf8'),
        mimeType: 'text/plain',
      },
    ];
    const fromHeader = scanPiStudioBundle(fake);
    scan.cspValid = fromHeader.cspValid;
  }

  return { httpsLive: html.ok, scan };
}
