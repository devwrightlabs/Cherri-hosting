/**
 * GS-CH-1 · Pre-Upload File Review on /deploy
 *
 * Pure client-side analyzer that inspects a chosen folder, file list, or ZIP
 * BEFORE upload begins and surfaces:
 *   - Total deployable file count & human-readable size
 *   - Root index.html check (root / nested / missing / zip) + clear fix hint
 *   - Skipped / ignored files (with explicit secret warning for .env / keys)
 *   - Top 5 largest included files with bundle share + oversized asset warning
 *
 * Pure client-side — zero backend changes, zero DB migrations.
 */

export interface PreUploadFileInput {
  path: string;
  size: number;
}

export interface SkippedFileInfo {
  path: string;
  reason: string;
  isSecretRisk: boolean;
}

export interface LargestFileInfo {
  path: string;
  size: number;
  formattedSize: string;
  percentOfBundle: number;
  isOversized: boolean;
}

export type IndexHtmlStatus = 'root' | 'nested' | 'missing' | 'zip';

export interface PreUploadReview {
  totalSelectedFiles: number;
  includedCount: number;
  includedPaths: string[];
  totalBytes: number;
  formattedTotalSize: string;
  indexHtmlStatus: IndexHtmlStatus;
  nestedIndexPath: string | null;
  indexHtmlHint: string;
  skippedFiles: SkippedFileInfo[];
  hasSecretWarning: boolean;
  largestFiles: LargestFileInfo[];
  oversizedCount: number;
  warnings: string[];
  readyToDeploy: boolean;
}

export interface SamplePreUploadBundle {
  id: string;
  label: string;
  description: string;
  files: PreUploadFileInput[];
}

export const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB
export const DEFAULT_OVERSIZED_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const IGNORED_SEGMENTS = new Set(['node_modules', '.git', '__MACOSX', '.next', '.cache']);
const IGNORED_FILENAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
const UNSUPPORTED_EXTENSIONS = new Set([
  '.exe',
  '.dmg',
  '.pkg',
  '.msi',
  '.bat',
  '.sh',
  '.psd',
  '.ai',
  '.sketch',
  '.fig',
  '.sqlite',
  '.db',
  '.log',
]);

export function formatBundleBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function normalizePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
}

function isSecretFile(baseName: string, lowerPath: string): boolean {
  const lower = baseName.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (lower.endsWith('.pem') || lower.endsWith('.key') || lower.endsWith('.p12')) return true;
  if (lower === 'id_rsa' || lower === 'id_ed25519' || lowerPath.includes('/.ssh/')) return true;
  return false;
}

function classifySkipped(normalizedPath: string): SkippedFileInfo | null {
  const parts = normalizedPath.split('/').filter(Boolean);
  const baseName = parts[parts.length - 1] ?? normalizedPath;
  const lower = baseName.toLowerCase();
  const lowerPath = normalizedPath.toLowerCase();

  if (isSecretFile(baseName, lowerPath)) {
    return {
      path: normalizedPath,
      reason: 'Contains secrets — skipped so credentials are never published publicly.',
      isSecretRisk: true,
    };
  }

  for (const seg of parts.slice(0, -1)) {
    if (IGNORED_SEGMENTS.has(seg)) {
      return {
        path: normalizedPath,
        reason: `Inside ignored folder (${seg}/)`,
        isSecretRisk: false,
      };
    }
  }

  if (IGNORED_FILENAMES.has(baseName)) {
    return {
      path: normalizedPath,
      reason: 'System metadata file',
      isSecretRisk: false,
    };
  }

  if (lower.endsWith('.map')) {
    return {
      path: normalizedPath,
      reason: 'Source map (.map) excluded from public bundle',
      isSecretRisk: false,
    };
  }

  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx > 0) {
    const ext = lower.slice(dotIdx);
    if (UNSUPPORTED_EXTENSIONS.has(ext)) {
      return {
        path: normalizedPath,
        reason: `Unsupported file type (${ext}) for static web hosting`,
        isSecretRisk: false,
      };
    }
  }

  return null;
}

export function analyzePreUploadFiles(
  files: PreUploadFileInput[],
  options?: {
    maxTotalBytes?: number;
    oversizedFileBytes?: number;
  },
): PreUploadReview {
  const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
  const oversizedFileBytes = options?.oversizedFileBytes ?? DEFAULT_OVERSIZED_FILE_BYTES;

  const normalized = files
    .map((f) => ({
      path: normalizePath(f.path),
      size: Math.max(0, Number.isFinite(f.size) ? f.size : 0),
    }))
    .filter((f) => f.path.length > 0);

  const skippedFiles: SkippedFileInfo[] = [];
  const included: PreUploadFileInput[] = [];

  for (const item of normalized) {
    const skip = classifySkipped(item.path);
    if (skip) {
      skippedFiles.push(skip);
    } else {
      included.push(item);
    }
  }

  const totalBytes = included.reduce((sum, f) => sum + f.size, 0);
  const effectivePaths = included.map((f) => f.path);

  // Determine index.html status
  let indexHtmlStatus: IndexHtmlStatus = 'missing';
  let nestedIndexPath: string | null = null;
  let indexHtmlHint =
    'No index.html found. Build your app first (for example npm run build) and choose the dist/ or build/ folder.';

  if (included.length === 1 && included[0].path.toLowerCase().endsWith('.zip')) {
    indexHtmlStatus = 'zip';
    indexHtmlHint = 'ZIP archive detected — Cherri will extract and verify root index.html on upload.';
  } else if (effectivePaths.some((p) => p.toLowerCase() === 'index.html')) {
    indexHtmlStatus = 'root';
    indexHtmlHint = 'index.html is at the bundle root — ready for Cloudflare Edge.';
  } else {
    const nested = effectivePaths.find((p) => p.toLowerCase().endsWith('/index.html'));
    if (nested) {
      indexHtmlStatus = 'nested';
      nestedIndexPath = nested;
      const folder = nested.slice(0, nested.lastIndexOf('/'));
      indexHtmlHint = `Found index.html inside "${folder}/". Select the "${folder}" folder directly so index.html sits at the root.`;
    }
  }

  const largestFiles: LargestFileInfo[] = [...included]
    .sort((a, b) => b.size - a.size)
    .slice(0, 5)
    .map((f) => ({
      path: f.path,
      size: f.size,
      formattedSize: formatBundleBytes(f.size),
      percentOfBundle: totalBytes > 0 ? Math.max(1, Math.round((f.size / totalBytes) * 100)) : 0,
      isOversized: f.size >= oversizedFileBytes,
    }));

  const oversizedCount = included.filter((f) => f.size >= oversizedFileBytes).length;
  const hasSecretWarning = skippedFiles.some((s) => s.isSecretRisk);

  const warnings: string[] = [];
  if (hasSecretWarning) {
    warnings.push('Secret files (.env or private keys) were detected and automatically skipped.');
  }
  if (indexHtmlStatus === 'nested' || indexHtmlStatus === 'missing') {
    warnings.push(indexHtmlHint);
  }
  if (totalBytes > maxTotalBytes) {
    warnings.push(
      `Bundle size (${formatBundleBytes(totalBytes)}) exceeds the ${formatBundleBytes(maxTotalBytes)} single-deploy limit.`,
    );
  } else if (oversizedCount > 0) {
    warnings.push(
      `${oversizedCount} large file${oversizedCount === 1 ? '' : 's'} over ${formatBundleBytes(oversizedFileBytes)} — compressing large assets speeds up Pi Browser loads.`,
    );
  }

  const readyToDeploy =
    included.length > 0 &&
    (indexHtmlStatus === 'root' || indexHtmlStatus === 'zip') &&
    totalBytes <= maxTotalBytes;

  return {
    totalSelectedFiles: normalized.length,
    includedCount: included.length,
    includedPaths: included.map((f) => f.path),
    totalBytes,
    formattedTotalSize: formatBundleBytes(totalBytes),
    indexHtmlStatus,
    nestedIndexPath,
    indexHtmlHint,
    skippedFiles,
    hasSecretWarning,
    largestFiles,
    oversizedCount,
    warnings,
    readyToDeploy,
  };
}

export const SAMPLE_PREUPLOAD_BUNDLES: SamplePreUploadBundle[] = [
  {
    id: 'healthy-pi-app',
    label: 'Healthy Pi app',
    description: 'Clean dist/ folder with root index.html and optimized assets.',
    files: [
      { path: 'index.html', size: 2_480 },
      { path: 'assets/index-D9a4k1.js', size: 184_320 },
      { path: 'assets/style-B8x2m0.css', size: 32_768 },
      { path: 'assets/hero-banner.webp', size: 245_760 },
      { path: 'validation-key.txt', size: 128 },
      { path: 'manifest.json', size: 640 },
      { path: 'assets/app.js.map', size: 410_000 },
      { path: '.DS_Store', size: 6_148 },
    ],
  },
  {
    id: 'issues-bundle',
    label: 'Bundle with issues',
    description: 'Nested index.html, accidental .env file, node_modules, and an oversized asset.',
    files: [
      { path: 'dist/index.html', size: 3_120 },
      { path: 'dist/assets/main.js', size: 420_000 },
      { path: 'dist/assets/intro-demo.mp4', size: 8_600_000 },
      { path: 'dist/assets/logo.png', size: 96_000 },
      { path: '.env.production', size: 512 },
      { path: 'node_modules/react/index.js', size: 78_000 },
      { path: '.git/HEAD', size: 23 },
      { path: 'installer.dmg', size: 14_000_000 },
    ],
  },
];

// ── 1-tap "Exclude secret files & continue" ─────────────────────────────────

/** True when a staged path is a secret file (.env, .env.*, *.pem, *.key, id_rsa, …). */
export function isSecretFilePath(rawPath: string): boolean {
  const normalized = normalizePath(rawPath);
  if (!normalized) return false;
  const parts = normalized.split('/').filter(Boolean);
  const baseName = parts[parts.length - 1] ?? normalized;
  return isSecretFile(baseName, normalized.toLowerCase());
}

export interface SecretExclusionResult<T extends { path: string }> {
  kept: T[];
  excluded: T[];
  excludedPaths: string[];
}

/**
 * Strip flagged secret files from a staged file list in place (returns a new
 * list) so the Pioneer can continue without re-selecting the whole bundle.
 * Works for real File entries ({ path }) and sample bundle inputs alike.
 */
export function excludeSecretFiles<T extends { path: string }>(files: T[]): SecretExclusionResult<T> {
  const kept: T[] = [];
  const excluded: T[] = [];
  for (const file of files) {
    if (isSecretFilePath(file.path)) excluded.push(file);
    else kept.push(file);
  }
  return { kept, excluded, excludedPaths: excluded.map((f) => f.path) };
}

/** Success toast copy after a 1-tap secret exclusion. */
export function secretExclusionToast(excludedCount: number, readyToDeploy: boolean): string {
  return readyToDeploy
    ? `Excluded ${excludedCount} secret file(s) — ready to deploy`
    : `Excluded ${excludedCount} secret file(s) — review the remaining checks before you deploy`;
}
