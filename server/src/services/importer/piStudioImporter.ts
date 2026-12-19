/**
 * 1-Click Pi App Studio Export Importer & Auto-Fixer
 *
 * Safe ZIP extraction (zip-slip + size-bomb guards) plus deterministic repairs
 * for the common Pi App Studio export issues:
 *   - missing Pi SDK v2 script
 *   - hardcoded Pi.init({ sandbox: true })
 *   - missing / unsafe Pi Browser _headers + CSP
 *   - missing validation-key.txt when the project has a configured key
 *
 * Pure transforms: callers persist/stage the returned files. The Auto-Fix Diff
 * Summary lists every check and every fix so the UI never has to guess.
 */

import AdmZip from 'adm-zip';
import {
  DeployFile,
  getMimeType,
  shouldIgnoreFile,
} from '../../utils/deployFiles';
import { readRawZipEntryNames } from './zipRawNames';

export const PI_SDK_SCRIPT_SRC = 'https://sdk.minepi.com/pi-sdk.js';
export const PI_SDK_SCRIPT_TAG = `<script src="${PI_SDK_SCRIPT_SRC}"></script>`;
export const PI_INIT_SNIPPET = '<script>Pi.init({ version: "2.0" });</script>';

/** Exact CSP required for Pi Browser / PiNet embedding. */
export const PI_BROWSER_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' https://sdk.minepi.com; connect-src 'self' https://socialchain.app; frame-ancestors 'self' https://*.pinet.com https://*.minepi.com";

export const PI_BROWSER_HEADERS_FILE =
  `/*\n  Content-Security-Policy: ${PI_BROWSER_CSP}\n  X-Content-Type-Options: nosniff\n`;

const DEFAULT_MAX_UNCOMPRESSED_BYTES = 1024 * 1024 * 1024; // 1 GB
const DEFAULT_MAX_FILES = 5000;
const VALIDATION_KEY_RE = /^[A-Za-z0-9_-]{20,512}$/;

export class ZipSlipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipSlipError';
  }
}

export class ZipBombError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ZipBombError';
  }
}

export interface ZipExtractLimits {
  maxUncompressedBytes?: number;
  maxFiles?: number;
}

export interface AutoFixCheck {
  id: string;
  passed: boolean;
  detail: string;
}

export interface AutoFixPatch {
  id: string;
  applied: boolean;
  detail: string;
}

export interface AutoFixSummary {
  checks: AutoFixCheck[];
  fixes: AutoFixPatch[];
}

export interface AutoFixResult {
  files: DeployFile[];
  summary: AutoFixSummary;
}

export interface AutoFixOptions {
  validationKey?: string | null;
}

export interface BundleScan {
  sdkV2Present: boolean;
  appStudioAuthActive: boolean;
  cspValid: boolean;
  hasXFrameOptions: boolean;
  validationKeyServed: boolean;
}

function cloneFiles(files: DeployFile[]): DeployFile[] {
  return files.map((f) => ({ ...f, buffer: Buffer.from(f.buffer) }));
}

function upsertFile(files: DeployFile[], path: string, content: string, mimeType: string): void {
  const idx = files.findIndex((f) => f.path === path);
  const next: DeployFile = { path, buffer: Buffer.from(content, 'utf8'), mimeType };
  if (idx === -1) files.push(next);
  else files[idx] = next;
}

/**
 * Reject archive entry names that would escape the extraction root.
 * Checks the raw name BEFORE any root-folder stripping.
 */
export function assertSafeZipPath(entryName: string): string {
  const normalized = entryName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new ZipSlipError(`ZIP entry "${entryName}" uses an absolute path.`);
  }
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    throw new ZipSlipError(`ZIP entry "${entryName}" escapes the archive root.`);
  }
  return normalized;
}

/**
 * Extract a Pi App Studio ZIP with zip-slip and size-bomb guards.
 * Declared uncompressed sizes are checked BEFORE getData() materialises bytes.
 */
export function extractPiStudioZip(buffer: Buffer, limits: ZipExtractLimits = {}): DeployFile[] {
  const maxBytes = limits.maxUncompressedBytes ?? DEFAULT_MAX_UNCOMPRESSED_BYTES;
  const maxFiles = limits.maxFiles ?? DEFAULT_MAX_FILES;

  // Check the on-disk central-directory names first. Some ZIP libraries rewrite
  // `../` segments when listing entries, which would hide a zip-slip payload.
  let rawNames: string[];
  try {
    rawNames = readRawZipEntryNames(buffer);
  } catch {
    throw new ZipSlipError('This file is not a readable ZIP archive.');
  }
  for (const rawName of rawNames) {
    assertSafeZipPath(rawName);
  }

  const zip = new AdmZip(buffer);
  const raw: DeployFile[] = [];
  let totalBytes = 0;
  let fileCount = 0;

  for (const entry of zip.getEntries()) {
    const safeName = assertSafeZipPath(entry.entryName);
    if (entry.isDirectory) continue;
    if (shouldIgnoreFile(safeName)) continue;

    fileCount += 1;
    if (fileCount > maxFiles) {
      throw new ZipBombError(`This ZIP contains more than ${maxFiles} files.`);
    }
    const declared = entry.header.size;
    totalBytes += declared;
    if (totalBytes > maxBytes) {
      throw new ZipBombError('This ZIP expands past the uncompressed size limit.');
    }

    const data = entry.getData();
    if (data.length > maxBytes || totalBytes - declared + data.length > maxBytes) {
      throw new ZipBombError('This ZIP expands past the uncompressed size limit.');
    }

    raw.push({
      buffer: data,
      path: safeName,
      mimeType: getMimeType(safeName),
    });
  }

  if (raw.length === 0) return raw;

  const roots = new Set(raw.map((f) => f.path.split('/')[0]));
  if (roots.size === 1) {
    const prefix = Array.from(roots)[0] + '/';
    const stripped = raw
      .map((f) => ({
        ...f,
        path: f.path.startsWith(prefix) ? f.path.slice(prefix.length) : f.path,
      }))
      .filter((f) => f.path.length > 0);
    if (stripped.length > 0) {
      for (const f of stripped) assertSafeZipPath(f.path);
      return stripped;
    }
  }

  return raw;
}

const PI_INIT_CALL_RE = /Pi\s*\.\s*init\s*\(\s*\{[\s\S]*?\}\s*\)/g;
const SANDBOX_TRUE_RE = /sandbox\s*:\s*true/;
const SDK_SCRIPT_RE = /sdk\.minepi\.com\/pi-sdk\.js/i;
const TEXT_EXTS = /\.(html?|js|mjs|cjs|jsx|ts|tsx)$/i;

function stripSandboxTrueFromInit(source: string): { text: string; stripped: boolean } {
  let stripped = false;
  const text = source.replace(PI_INIT_CALL_RE, (call) => {
    if (!SANDBOX_TRUE_RE.test(call)) return call;
    stripped = true;
    return 'Pi.init({ version: "2.0" })';
  });
  return { text, stripped };
}

function injectSdkIntoHtml(html: string): string {
  const snippet = `${PI_SDK_SCRIPT_TAG}\n${PI_INIT_SNIPPET}`;
  const headClose = html.match(/<\/head\s*>/i);
  if (headClose && headClose.index !== undefined) {
    return html.slice(0, headClose.index) + snippet + '\n' + html.slice(headClose.index);
  }
  const headOpen = html.match(/<head[^>]*>/i);
  if (headOpen && headOpen.index !== undefined) {
    const at = headOpen.index + headOpen[0].length;
    return html.slice(0, at) + '\n' + snippet + html.slice(at);
  }
  const bodyClose = html.match(/<\/body\s*>/i);
  if (bodyClose && bodyClose.index !== undefined) {
    return html.slice(0, bodyClose.index) + snippet + '\n' + html.slice(bodyClose.index);
  }
  return snippet + '\n' + html;
}

function injectInitIntoHtml(html: string): string {
  const headClose = html.match(/<\/head\s*>/i);
  if (headClose && headClose.index !== undefined) {
    return html.slice(0, headClose.index) + PI_INIT_SNIPPET + '\n' + html.slice(headClose.index);
  }
  return PI_INIT_SNIPPET + '\n' + html;
}

function headersAreCompliant(content: string): boolean {
  if (/X-Frame-Options/i.test(content)) return false;
  if (!/Content-Security-Policy:/i.test(content)) return false;
  if (!/script-src[^;]*https:\/\/sdk\.minepi\.com/.test(content)) return false;
  if (!/connect-src\s+'self'\s+https:\/\/socialchain\.app/.test(content)) return false;
  if (!/frame-ancestors\s+'self'\s+https:\/\/\*\.pinet\.com\s+https:\/\/\*\.minepi\.com/.test(content)) {
    return false;
  }
  return true;
}

function rewriteHeaders(existing: string | null): string {
  if (!existing) return PI_BROWSER_HEADERS_FILE;
  const withoutXfo = existing
    .split(/\r?\n/)
    .filter((line) => !/X-Frame-Options/i.test(line))
    .join('\n');
  if (headersAreCompliant(withoutXfo) && !/X-Frame-Options/i.test(existing)) {
    return existing.endsWith('\n') ? existing : existing + '\n';
  }
  // Keep any non-CSP, non-XFO lines the export already had, then write the
  // required Pi Browser CSP block.
  const kept = withoutXfo
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '' && !/Content-Security-Policy/i.test(line) && line.trim() !== '/*')
    .join('\n');
  return kept ? `${PI_BROWSER_HEADERS_FILE}${kept}\n` : PI_BROWSER_HEADERS_FILE;
}

export function scanPiStudioBundle(files: DeployFile[]): BundleScan {
  let sdkScript = false;
  let sdkInitV2 = false;
  let appStudioAuthActive = false;
  const headers = files.find((f) => f.path === '_headers' || f.path.endsWith('/_headers'));
  const headersText = headers ? headers.buffer.toString('utf8') : '';
  const htmlJoined = files
    .filter((f) => /\.html?$/i.test(f.path) || TEXT_EXTS.test(f.path))
    .map((f) => f.buffer.subarray(0, 2 * 1024 * 1024).toString('utf8'))
    .join('\n');

  if (SDK_SCRIPT_RE.test(htmlJoined)) sdkScript = true;
  if (/Pi\s*\.\s*init\s*\(\s*\{[^}]*version\s*:\s*["']2\.0["']/.test(htmlJoined)) sdkInitV2 = true;
  if (
    /Pi\s*\.\s*authenticate\s*\(/.test(htmlJoined) ||
    /appstudio-u7cm9zhmha0ruwv8\.piappengine\.com\/pi\/auth/i.test(htmlJoined) ||
    /scopes\s*:\s*\[[^\]]*username/.test(htmlJoined)
  ) {
    appStudioAuthActive = true;
  }

  const validation = files.find(
    (f) => f.path === 'validation-key.txt' || f.path.endsWith('/validation-key.txt'),
  );

  return {
    sdkV2Present: sdkScript && sdkInitV2,
    appStudioAuthActive,
    cspValid: headers ? headersAreCompliant(headersText) : false,
    hasXFrameOptions: /X-Frame-Options/i.test(headersText) || /X-Frame-Options/i.test(htmlJoined),
    validationKeyServed: Boolean(validation && validation.buffer.toString('utf8').trim().length > 0),
  };
}

/**
 * Inspect a Pi App Studio export and apply the standard auto-fixes.
 * Idempotent: a already-correct bundle comes back with passed checks and
 * applied:false fixes.
 */
export function autoFixPiStudioExport(input: DeployFile[], options: AutoFixOptions = {}): AutoFixResult {
  const files = cloneFiles(input);
  const checks: AutoFixCheck[] = [];
  const fixes: AutoFixPatch[] = [];

  let sdkMissing = false;
  let initMissing = false;
  let sandboxFound = false;
  let sandboxStripped = false;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    if (!TEXT_EXTS.test(f.path) && !/\.html?$/i.test(f.path)) continue;
    let text = f.buffer.toString('utf8');
    const stripped = stripSandboxTrueFromInit(text);
    if (stripped.stripped) {
      sandboxFound = true;
      sandboxStripped = true;
      text = stripped.text;
    } else if (SANDBOX_TRUE_RE.test(text) && /Pi\s*\.\s*init/.test(text)) {
      sandboxFound = true;
    }
    files[i] = { ...f, buffer: Buffer.from(text, 'utf8') };
  }

  const htmlFiles = files.filter((f) => /\.html?$/i.test(f.path));
  const entry =
    htmlFiles.find((f) => f.path === 'index.html') ??
    htmlFiles.slice().sort((a, b) => a.path.split('/').length - b.path.split('/').length)[0];

  const joined = files
    .filter((f) => TEXT_EXTS.test(f.path) || /\.html?$/i.test(f.path))
    .map((f) => f.buffer.toString('utf8'))
    .join('\n');

  if (!SDK_SCRIPT_RE.test(joined)) sdkMissing = true;
  if (!/Pi\s*\.\s*init\s*\(/.test(joined)) initMissing = true;

  if (entry && (sdkMissing || initMissing)) {
    let html = entry.buffer.toString('utf8');
    if (sdkMissing) html = injectSdkIntoHtml(html);
    else if (initMissing) html = injectInitIntoHtml(html);
    const idx = files.findIndex((f) => f.path === entry.path);
    files[idx] = { ...entry, buffer: Buffer.from(html, 'utf8') };
  }

  checks.push({
    id: 'pi-sdk-script',
    passed: !sdkMissing,
    detail: sdkMissing
      ? 'Pi SDK script was missing and has been injected into <head>.'
      : 'Pi SDK script (https://sdk.minepi.com/pi-sdk.js) is present.',
  });
  fixes.push({
    id: 'pi-sdk-script',
    applied: sdkMissing,
    detail: sdkMissing
      ? `Injected <script src="${PI_SDK_SCRIPT_SRC}"></script> into the entry HTML <head>.`
      : 'Pi SDK script already present; no injection needed.',
  });

  checks.push({
    id: 'pi-init-v2',
    passed: !initMissing && !sandboxFound,
    detail: sandboxFound
      ? 'Pi.init had a hardcoded sandbox:true flag; it was rewritten to version 2.0 with no sandbox flag so Pi Browser can auto-detect the environment.'
      : initMissing
        ? 'Pi.init({ version: "2.0" }) was missing and has been added without a sandbox flag.'
        : 'Pi.init is present with no hardcoded sandbox:true flag.',
  });
  fixes.push({
    id: 'strip-sandbox-true',
    applied: sandboxStripped,
    detail: sandboxStripped
      ? 'Removed hardcoded sandbox:true from Pi.init so the SDK auto-detects Pi Browser.'
      : 'No hardcoded sandbox:true flag found.',
  });
  if (initMissing && !sdkMissing) {
    fixes.push({
      id: 'pi-init-v2',
      applied: true,
      detail: 'Injected Pi.init({ version: "2.0" }) with no sandbox flag.',
    });
  } else if (initMissing && sdkMissing) {
    fixes.push({
      id: 'pi-init-v2',
      applied: true,
      detail: 'Injected Pi.init({ version: "2.0" }) with no sandbox flag.',
    });
  } else {
    fixes.push({
      id: 'pi-init-v2',
      applied: false,
      detail: 'Pi.init already present.',
    });
  }

  const headersFile = files.find((f) => f.path === '_headers');
  const existingHeaders = headersFile ? headersFile.buffer.toString('utf8') : null;
  const headersOk = existingHeaders !== null && headersAreCompliant(existingHeaders);
  const nextHeaders = rewriteHeaders(existingHeaders);
  const headersChanged = existingHeaders !== nextHeaders;
  if (!headersOk || headersChanged) {
    upsertFile(files, '_headers', nextHeaders, 'text/plain');
  }
  checks.push({
    id: 'csp-headers',
    passed: headersOk,
    detail: headersOk
      ? 'Pi Browser _headers / CSP is valid and does not set X-Frame-Options.'
      : 'Pi Browser _headers / CSP was missing or unsafe and has been written.',
  });
  fixes.push({
    id: 'csp-headers',
    applied: !headersOk,
    detail: !headersOk
      ? 'Wrote _headers with Pi Browser CSP (sdk.minepi.com, socialchain.app, frame-ancestors) and without X-Frame-Options.'
      : '_headers already matched the Pi Browser CSP.',
  });

  const existingKey = files.find((f) => f.path === 'validation-key.txt');
  const configured = (options.validationKey ?? '').trim();
  const configuredOk = VALIDATION_KEY_RE.test(configured);
  if (existingKey && existingKey.buffer.toString('utf8').trim().length > 0) {
    checks.push({
      id: 'validation-key',
      passed: true,
      detail: 'validation-key.txt is already in the export and was preserved.',
    });
    fixes.push({
      id: 'validation-key',
      applied: false,
      detail: 'Preserved existing validation-key.txt.',
    });
  } else if (configuredOk) {
    upsertFile(files, 'validation-key.txt', configured, 'text/plain');
    checks.push({
      id: 'validation-key',
      passed: false,
      detail: 'validation-key.txt was missing; the project Pi validation key was written to the site root.',
    });
    fixes.push({
      id: 'validation-key',
      applied: true,
      detail: 'Scaffolded validation-key.txt from the project Pi validation key.',
    });
  } else {
    checks.push({
      id: 'validation-key',
      passed: false,
      detail:
        'validation-key.txt is missing and this project has no Pi validation key configured yet.',
    });
    fixes.push({
      id: 'validation-key',
      applied: false,
      detail: 'No validation key available to scaffold.',
    });
  }

  return { files, summary: { checks, fixes } };
}
