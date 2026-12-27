/**
 * Missing Asset & Broken Local Link Map (Cherri Hosting).
 *
 * Problem: a site deploys "successfully" but images, stylesheets, or scripts
 * 404 because the HTML points at files that were never uploaded, were renamed,
 * or differ only by letter case (Cloudflare Pages paths are case-sensitive).
 *
 * Pure client-side scan of the chosen bundle. Zero network, zero DB.
 */

export interface AssetBundleFile {
  path: string;
  /** Text contents for .html/.htm/.css files. Other files may omit content. */
  content?: string;
}

export type MissingAssetKind = 'missing' | 'case-mismatch' | 'root-relative-missing';

export interface MissingAssetFinding {
  from: string;
  reference: string;
  resolved: string;
  kind: MissingAssetKind;
  /** Suggested existing path when the only problem is letter case. */
  suggestion?: string;
}

export interface AssetMapReport {
  scannedFiles: number;
  referencesChecked: number;
  findings: MissingAssetFinding[];
  status: 'empty' | 'pass' | 'warn';
  summary: string;
}

const TEXT_EXT = /\.(html?|css)$/i;
const SKIP_SCHEME = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i;

export function normalizeBundlePath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function dirname(path: string): string {
  const i = path.lastIndexOf('/');
  return i === -1 ? '' : path.slice(0, i);
}

/** Resolve a local reference against the file that contains it. */
export function resolveLocalReference(fromFile: string, reference: string): string | null {
  let ref = reference.trim();
  if (!ref || SKIP_SCHEME.test(ref)) return null;
  ref = ref.split('#')[0].split('?')[0];
  if (!ref) return null;
  try {
    ref = decodeURIComponent(ref);
  } catch {
    /* keep raw */
  }
  const rootRelative = ref.startsWith('/');
  const base = rootRelative ? '' : dirname(normalizeBundlePath(fromFile));
  const parts = (base ? base.split('/') : []).concat(ref.split('/'));
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join('/');
}

function stripComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

/** Collect local references from one HTML or CSS file. */
export function extractLocalReferences(path: string, content: string): string[] {
  const text = stripComments(content);
  const refs: string[] = [];
  if (/\.css$/i.test(path)) {
    for (const m of text.matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) refs.push(m[2]);
    for (const m of text.matchAll(/@import\s+(?:url\()?\s*['"]([^'"]+)['"]/gi)) refs.push(m[1]);
    return refs;
  }
  for (const m of text.matchAll(/\s(?:src|href|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const value = m[1] ?? m[2] ?? m[3] ?? '';
    // Ignore <a href> page links that are routes, but keep stylesheet/icon links.
    refs.push(value);
  }
  for (const m of text.matchAll(/\ssrcset\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const set = m[1] ?? m[2] ?? '';
    for (const candidate of set.split(',')) {
      const url = candidate.trim().split(/\s+/)[0];
      if (url) refs.push(url);
    }
  }
  for (const m of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) {
    for (const u of m[1].matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi)) refs.push(u[2]);
  }
  return refs;
}

function looksLikeAsset(ref: string): boolean {
  const clean = ref.split('#')[0].split('?')[0];
  return /\.[a-z0-9]{2,5}$/i.test(clean);
}

export function buildMissingAssetMap(files: AssetBundleFile[]): AssetMapReport {
  if (!files.length) {
    return {
      scannedFiles: 0,
      referencesChecked: 0,
      findings: [],
      status: 'empty',
      summary: 'Choose your site files to see which images, styles, or scripts would 404 after deploy.',
    };
  }
  const paths = new Set(files.map((f) => normalizeBundlePath(f.path)));
  const lower = new Map<string, string>();
  for (const p of paths) if (!lower.has(p.toLowerCase())) lower.set(p.toLowerCase(), p);

  // If the bundle nests everything under one top folder (e.g. dist/), root-relative
  // links resolve from that folder too.
  const roots = new Set<string>();
  for (const p of paths) {
    const i = p.indexOf('/');
    roots.add(i === -1 ? '' : p.slice(0, i));
  }
  const nestedRoot = roots.size === 1 ? Array.from(roots)[0] : '';

  const findings: MissingAssetFinding[] = [];
  const seen = new Set<string>();
  let scannedFiles = 0;
  let referencesChecked = 0;

  for (const file of files) {
    const from = normalizeBundlePath(file.path);
    if (!TEXT_EXT.test(from) || typeof file.content !== 'string') continue;
    scannedFiles += 1;
    for (const ref of extractLocalReferences(from, file.content)) {
      const trimmed = ref.trim();
      if (!trimmed || SKIP_SCHEME.test(trimmed)) continue;
      // Page links (<a href="about.html">) are checked too, but extensionless routes are skipped.
      if (!looksLikeAsset(trimmed)) continue;
      const resolved = resolveLocalReference(from, trimmed);
      if (resolved === null) continue;
      referencesChecked += 1;
      const candidates = [resolved];
      if (trimmed.startsWith('/') && nestedRoot) candidates.push(nestedRoot + '/' + resolved);
      if (candidates.some((c) => paths.has(c))) continue;
      const key = from + '|' + trimmed;
      if (seen.has(key)) continue;
      seen.add(key);
      const caseHit = candidates.map((c) => lower.get(c.toLowerCase())).find(Boolean);
      if (caseHit) {
        findings.push({ from, reference: trimmed, resolved, kind: 'case-mismatch', suggestion: caseHit });
      } else {
        findings.push({
          from,
          reference: trimmed,
          resolved,
          kind: trimmed.startsWith('/') ? 'root-relative-missing' : 'missing',
        });
      }
    }
  }

  if (scannedFiles === 0) {
    return {
      scannedFiles,
      referencesChecked,
      findings,
      status: 'empty',
      summary: 'No HTML or CSS files found in that selection, so there are no local links to check.',
    };
  }
  if (findings.length === 0) {
    return {
      scannedFiles,
      referencesChecked,
      findings,
      status: 'pass',
      summary: `All ${referencesChecked} local file reference${referencesChecked === 1 ? '' : 's'} in ${scannedFiles} HTML/CSS file${scannedFiles === 1 ? '' : 's'} point at files in this upload.`,
    };
  }
  return {
    scannedFiles,
    referencesChecked,
    findings,
    status: 'warn',
    summary: `${findings.length} local reference${findings.length === 1 ? '' : 's'} would break after deploy. Fix the path or add the missing file before you publish.`,
  };
}

export function missingAssetFixHint(f: MissingAssetFinding): string {
  if (f.kind === 'case-mismatch') {
    return `${f.from} asks for "${f.reference}", but the uploaded file is "${f.suggestion}". Match the letter case exactly.`;
  }
  if (f.kind === 'root-relative-missing') {
    return `${f.from} asks for "${f.reference}" from the site root, and no "${f.resolved}" is in this upload.`;
  }
  return `${f.from} asks for "${f.reference}" (looked for "${f.resolved}"), which is not in this upload.`;
}

export const SAMPLE_BROKEN_ASSET_BUNDLE: AssetBundleFile[] = [
  {
    path: 'index.html',
    content: `<!doctype html><html><head>
<link rel="stylesheet" href="css/style.css">
<link rel="stylesheet" href="css/Theme.css">
</head><body>
<img src="images/hero.png" alt="Hero">
<img src="/images/logo.svg" alt="Logo">
<script src="https://sdk.minepi.com/pi-sdk.js"></script>
<a href="https://minepi.com">Pi</a>
</body></html>`,
  },
  { path: 'css/style.css', content: 'body { background: url("../images/bg.webp") center; }' },
  { path: 'css/theme.css', content: 'h1 { color: #0FB5AE; }' },
  { path: 'images/logo.svg', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
];

export const MAX_ASSET_TEXT_BYTES = 2 * 1024 * 1024;
const TEXT_FILE_FOR_SCAN = /\.(html?|css)$/i;

export interface PickedBundleEntry {
  file: File;
  /** Path relative to the dropped/selected folder, when known. */
  path?: string;
}

/**
 * Keep folder paths whenever they are known: an explicit path from a dropped
 * folder, then the directory picker's webkitRelativePath, then the bare name.
 */
export function bundlePathForEntry(entry: PickedBundleEntry): string {
  const explicit = (entry.path || '').trim();
  const relative = ((entry.file as File & { webkitRelativePath?: string }).webkitRelativePath || '').trim();
  return normalizeBundlePath(explicit || relative || entry.file.name);
}

export function isOversizedTextFile(path: string, size: number): boolean {
  return TEXT_FILE_FOR_SCAN.test(path) && size > MAX_ASSET_TEXT_BYTES;
}

export function skippedLargeFilesNotice(paths: string[]): string {
  if (paths.length === 0) return '';
  const shown = paths.slice(0, 5).join(', ');
  const more = paths.length > 5 ? ` and ${paths.length - 5} more` : '';
  const noun = paths.length === 1 ? 'file' : 'files';
  const verb = paths.length === 1 ? 'was' : 'were';
  return `${paths.length} HTML/CSS ${noun} over 2 MB ${verb} skipped and not checked for broken links: ${shown}${more}. Split or minify ${paths.length === 1 ? 'it' : 'them'} and check again.`;
}

type FsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, err: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (e: FsEntry[]) => void, err: (e: unknown) => void) => void };
};

async function readAllDirectoryEntries(dir: FsEntry): Promise<FsEntry[]> {
  const reader = dir.createReader?.();
  if (!reader) return [];
  const all: FsEntry[] = [];
  for (;;) {
    const batch = await new Promise<FsEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (batch.length === 0) return all;
    all.push(...batch);
  }
}

async function walkDirectory(dir: FsEntry, basePath: string, out: PickedBundleEntry[], depth: number): Promise<void> {
  for (const child of await readAllDirectoryEntries(dir)) {
    const childPath = basePath ? `${basePath}/${child.name}` : child.name;
    if (child.isFile && child.file) {
      const file = await new Promise<File>((resolve, reject) => child.file!(resolve, reject));
      out.push({ file, path: childPath });
    } else if (child.isDirectory && depth < 16) {
      if (child.name === 'node_modules' || child.name === '.git') continue;
      await walkDirectory(child, childPath, out, depth + 1);
    }
  }
}

/**
 * Read a drop, walking dropped folders so files keep their folder paths
 * ("Check files" otherwise only ever sees bare file names).
 */
export async function entriesFromDrop(dataTransfer: DataTransfer): Promise<PickedBundleEntry[]> {
  const items = Array.from(dataTransfer.items ?? []);
  const roots: FsEntry[] = [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = (item as DataTransferItem & { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.();
    if (entry) roots.push(entry);
  }
  if (roots.length === 0) {
    return Array.from(dataTransfer.files ?? []).map((file) => ({ file }));
  }
  const out: PickedBundleEntry[] = [];
  for (const root of roots) {
    if (root.isDirectory) {
      // Keep the dropped folder's own name, like the folder picker's webkitRelativePath does.
      await walkDirectory(root, root.name, out, 0);
    } else if (root.isFile && root.file) {
      const file = await new Promise<File>((resolve, reject) => root.file!(resolve, reject));
      out.push({ file, path: root.name });
    }
  }
  return out;
}
