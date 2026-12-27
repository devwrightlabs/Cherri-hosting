/**
 * Compare Two Versions of Your Site (Cherri Hosting).
 *
 * Problem: you upload an updated site and cannot tell, on a phone, whether the
 * update quietly dropped a page, removed validation-key.txt, broke a link that
 * worked before, or removed the social preview tags that make a shared link
 * show a title and image.
 *
 * Pure client-side comparison of two chosen bundles. Zero network, zero DB.
 * File contents are compared in memory only and never copied into the report.
 */

import {
  buildMissingAssetMap,
  normalizeBundlePath,
  type AssetBundleFile,
} from './missingAssetMap';
import { isSecretFilePath } from './preUploadReview';

export interface VersionFile {
  path: string;
  size?: number;
  /** Text for HTML/CSS/_headers/text files. Other files compare by size. */
  content?: string;
}

export type VersionChangeKind = 'added' | 'removed' | 'changed';

export interface VersionFileChange {
  path: string;
  kind: VersionChangeKind;
  /** True when the file is a secret file (.env, *.pem, …). */
  secret: boolean;
}

export type RegressionSeverity = 'blocker' | 'warning';

export interface VersionRegression {
  id: string;
  severity: RegressionSeverity;
  title: string;
  detail: string;
  fix: string;
  /** Copyable snippet that fixes the problem, when one exists. */
  snippet?: string;
}

export type VersionCompareStatus = 'empty' | 'identical' | 'changed' | 'regression';

export interface VersionCompareReport {
  status: VersionCompareStatus;
  headline: string;
  summary: string;
  previousCount: number;
  nextCount: number;
  unchangedCount: number;
  added: VersionFileChange[];
  removed: VersionFileChange[];
  changed: VersionFileChange[];
  regressions: VersionRegression[];
  improvements: string[];
  notes: string[];
  /** Folder names removed from each side so a wrapped folder still lines up. */
  unwrapped: { previous: string; next: string };
}

const TEXT_COMPARE = /\.(html?|css|js|mjs|txt|json|svg|xml|webmanifest)$|(^|\/)_(headers|redirects)$/i;
export const VERSION_TEXT_FILE = TEXT_COMPARE;

function norm(path: string): string {
  return normalizeBundlePath(path).replace(/^\/+/, '');
}

function isJunk(path: string): boolean {
  const base = path.split('/').pop() ?? path;
  return base === '.DS_Store' || path.startsWith('__MACOSX/') || base === 'Thumbs.db';
}

/**
 * Folder pickers and dropped folders prefix every path with the chosen
 * folder's own name, while a ZIP of the same site may not. Remove one shared
 * top-level folder when the site root (index.html) sits inside it.
 */
export function unwrapVersionRoot(files: VersionFile[]): { files: VersionFile[]; removed: string } {
  const cleaned = files
    .map((f) => ({ ...f, path: norm(f.path) }))
    .filter((f) => f.path && !isJunk(f.path));
  if (cleaned.length === 0) return { files: cleaned, removed: '' };
  if (cleaned.some((f) => f.path.toLowerCase() === 'index.html')) return { files: cleaned, removed: '' };
  const roots = new Set(cleaned.map((f) => (f.path.includes('/') ? f.path.split('/')[0] : '')));
  if (roots.size !== 1) return { files: cleaned, removed: '' };
  const root = Array.from(roots)[0];
  if (!root) return { files: cleaned, removed: '' };
  const stripped = cleaned.map((f) => ({ ...f, path: f.path.slice(root.length + 1) })).filter((f) => f.path);
  const hasIndex = stripped.some((f) => f.path.toLowerCase() === 'index.html');
  return hasIndex ? { files: stripped, removed: root } : { files: cleaned, removed: '' };
}

function indexByPath(files: VersionFile[]): Map<string, VersionFile> {
  const map = new Map<string, VersionFile>();
  for (const f of files) map.set(f.path, f);
  return map;
}

function findFile(map: Map<string, VersionFile>, lowerPath: string): VersionFile | undefined {
  for (const [p, f] of map) if (p.toLowerCase() === lowerPath) return f;
  return undefined;
}

function sameContent(a: VersionFile, b: VersionFile): boolean {
  if (typeof a.content === 'string' && typeof b.content === 'string') {
    return a.content.replace(/\r\n/g, '\n') === b.content.replace(/\r\n/g, '\n');
  }
  if (typeof a.size === 'number' && typeof b.size === 'number') return a.size === b.size;
  return true;
}

interface SocialTag {
  key: string;
  label: string;
}

const SOCIAL_TAGS: SocialTag[] = [
  { key: 'og:title', label: 'og:title' },
  { key: 'og:description', label: 'og:description' },
  { key: 'og:image', label: 'og:image' },
];

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

/** Decode HTML entities once, so a restore snippet does not encode them again. */
function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (all, body: string) => {
    if (body[0] === '#') {
      const hex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return all;
      try {
        return String.fromCodePoint(code);
      } catch {
        return all;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? all;
  });
}

/** Split a tag into attributes. Quoted values may contain ">" or "<". */
function parseTagAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  while (i < tag.length && !/\s/.test(tag[i])) i += 1; // skip "<meta"
  while (i < tag.length) {
    while (i < tag.length && /\s/.test(tag[i])) i += 1;
    if (i >= tag.length || tag[i] === '>' || tag[i] === '/') break;
    const nameStart = i;
    while (i < tag.length && !/[\s=/>]/.test(tag[i])) i += 1;
    const name = tag.slice(nameStart, i).toLowerCase();
    while (i < tag.length && /\s/.test(tag[i])) i += 1;
    let value = '';
    if (tag[i] === '=') {
      i += 1;
      while (i < tag.length && /\s/.test(tag[i])) i += 1;
      const quote = tag[i];
      if (quote === '"' || quote === "'") {
        i += 1;
        const valueStart = i;
        while (i < tag.length && tag[i] !== quote) i += 1;
        value = tag.slice(valueStart, i);
        if (tag[i] === quote) i += 1;
      } else {
        const valueStart = i;
        while (i < tag.length && !/[\s>]/.test(tag[i])) i += 1;
        value = tag.slice(valueStart, i);
      }
    }
    if (name && !(name in attrs)) attrs[name] = decodeHtmlEntities(value).trim();
  }
  return attrs;
}

/** Meta tags, ending at ">" only when that ">" is not inside a quoted value. */
function findMetaTags(html: string): string[] {
  const tags: string[] = [];
  const startRe = /<meta\b/gi;
  let match: RegExpExecArray | null;
  while ((match = startRe.exec(html))) {
    let i = match.index + match[0].length;
    let quote: string | null = null;
    for (; i < html.length; i += 1) {
      const ch = html[i];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
    }
    tags.push(html.slice(match.index, Math.min(i + 1, html.length)));
    startRe.lastIndex = i + 1;
  }
  return tags;
}

/** Remove closed HTML comments. Stops at the first unclosed <!-- so a large file of unclosed comments stays linear. */
function stripHtmlComments(html: string): string {
  let out = '';
  let i = 0;
  while (i < html.length) {
    const start = html.indexOf('<!--', i);
    if (start === -1) {
      out += html.slice(i);
      break;
    }
    const end = html.indexOf('-->', start + 4);
    if (end === -1) {
      out += html.slice(i);
      break;
    }
    out += html.slice(i, start);
    i = end + 3;
  }
  return out;
}

/** Read social preview meta tags from an HTML document. Missing or empty tags are absent. */
export function readSocialPreviewTags(html: string): Record<string, string> {
  const out: Record<string, string> = {};
  const head = stripHtmlComments(html);
  for (const tag of findMetaTags(head)) {
    const attrs = parseTagAttributes(tag);
    const key = (attrs.property ?? attrs.name ?? '').toLowerCase();
    if (!key) continue;
    const content = attrs.content;
    if (content) out[key] = content;
  }
  return out;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function socialPreviewSnippet(previous: Record<string, string>, missing: string[]): string {
  return missing
    .map((key) => '<meta property="' + key + '" content="' + escapeAttr(previous[key] ?? '') + '" />')
    .join('\n');
}

function framingBlockers(files: Map<string, VersionFile>): string[] {
  const found: string[] = [];
  const headers = findFile(files, '_headers');
  if (headers && typeof headers.content === 'string') {
    if (/^\s*x-frame-options\s*:\s*(deny|sameorigin)/im.test(headers.content)) found.push('_headers sets X-Frame-Options');
    const fa = headers.content.match(/frame-ancestors([^;\n]*)/i);
    if (fa && !/\*/.test(fa[1]) ) {
      if (/'none'/i.test(fa[1]) || !/pinet\.com|minepi\.com/i.test(fa[1])) found.push('_headers limits frame-ancestors');
    }
  }
  for (const [p, f] of files) {
    if (!/\.html?$/i.test(p) || typeof f.content !== 'string') continue;
    if (/<meta[^>]+http-equiv\s*=\s*["']?x-frame-options/i.test(f.content)) found.push(p + ' sets X-Frame-Options');
  }
  return found;
}

function brokenKeys(files: VersionFile[]): Map<string, string> {
  const report = buildMissingAssetMap(files as AssetBundleFile[]);
  const map = new Map<string, string>();
  for (const f of report.findings) {
    map.set(f.from + ' -> ' + f.reference, f.kind === 'case-mismatch'
      ? f.from + ' asks for "' + f.reference + '", but the file is "' + f.suggestion + '".'
      : f.from + ' asks for "' + f.reference + '", which is not in the new version.');
  }
  return map;
}

function plural(n: number, one: string, many = one + 's'): string {
  return n + ' ' + (n === 1 ? one : many);
}

export function compareSiteVersions(previousInput: VersionFile[], nextInput: VersionFile[]): VersionCompareReport {
  const prevU = unwrapVersionRoot(previousInput);
  const nextU = unwrapVersionRoot(nextInput);
  const previous = indexByPath(prevU.files);
  const next = indexByPath(nextU.files);
  const base: Omit<VersionCompareReport, 'status' | 'headline' | 'summary'> = {
    previousCount: previous.size,
    nextCount: next.size,
    unchangedCount: 0,
    added: [],
    removed: [],
    changed: [],
    regressions: [],
    improvements: [],
    notes: [],
    unwrapped: { previous: prevU.removed, next: nextU.removed },
  };
  if (previous.size === 0 || next.size === 0) {
    const missingSide = previous.size === 0 && next.size === 0
      ? 'Choose the previous version and the new version to compare them.'
      : previous.size === 0
        ? 'Now choose the previous version to compare against.'
        : 'Now choose the new version you want to publish.';
    return { ...base, status: 'empty', headline: 'Compare two versions before you publish', summary: missingSide };
  }

  let unchanged = 0;
  for (const [p, f] of next) {
    const before = previous.get(p);
    const change = (kind: VersionChangeKind): VersionFileChange => ({ path: p, kind, secret: isSecretFilePath(p) });
    if (!before) base.added.push(change('added'));
    else if (sameContent(before, f)) unchanged += 1;
    else base.changed.push(change('changed'));
  }
  for (const p of previous.keys()) {
    if (!next.has(p)) base.removed.push({ path: p, kind: 'removed', secret: isSecretFilePath(p) });
  }
  base.unchangedCount = unchanged;
  const byPath = (a: VersionFileChange, b: VersionFileChange) => a.path.localeCompare(b.path);
  base.added.sort(byPath);
  base.removed.sort(byPath);
  base.changed.sort(byPath);

  const regressions = base.regressions;
  const prevIndex = findFile(previous, 'index.html');
  const nextIndex = findFile(next, 'index.html');
  if (!nextIndex) {
    regressions.push({
      id: 'index-missing',
      severity: 'blocker',
      title: 'The new version has no index.html at its root',
      detail: prevIndex
        ? 'The previous version had index.html, but the new version does not, so the live site would show an error instead of your home page.'
        : 'Neither version has index.html at its root. Hosting needs index.html at the top of the site folder.',
      fix: 'Move index.html to the top level of the new version, or export the build output folder rather than its parent.',
    });
  }

  const prevKey = findFile(previous, 'validation-key.txt');
  const nextKey = findFile(next, 'validation-key.txt');
  if (prevKey && !nextKey) {
    regressions.push({
      id: 'validation-key-removed',
      severity: 'blocker',
      title: 'validation-key.txt was removed',
      detail: 'The previous version included validation-key.txt, but the new version does not. Pi uses this file to confirm you own the app domain.',
      fix: 'Copy validation-key.txt from the previous version into the root of the new version.',
    });
  } else if (prevKey && nextKey && !sameContent(prevKey, nextKey)) {
    regressions.push({
      id: 'validation-key-changed',
      severity: 'warning',
      title: 'validation-key.txt changed',
      detail: 'The contents of validation-key.txt differ between the two versions. If this was not intentional, Pi domain validation can fail.',
      fix: 'Check that the new validation-key.txt is the key from your Pi Developer Portal listing.',
    });
  }

  // Cherri serves /pi-app-validation.txt with the same bytes as /validation-key.txt.
  // A rebuild can drop or change that mirror while validation-key.txt itself stays put.
  const prevMirror = findFile(previous, 'pi-app-validation.txt');
  const nextMirror = findFile(next, 'pi-app-validation.txt');
  if (prevMirror && !nextMirror) {
    regressions.push({
      id: 'pi-app-validation-removed',
      severity: 'warning',
      title: 'pi-app-validation.txt was removed',
      detail: 'The previous version included pi-app-validation.txt, but the new version does not. Cherri serves this file as a copy of validation-key.txt, so a check that reads /pi-app-validation.txt would stop finding the key.',
      fix: nextKey
        ? 'Copy validation-key.txt from the new version and save the copy as pi-app-validation.txt in the root of the new version.'
        : 'Copy pi-app-validation.txt from the previous version into the root of the new version.',
    });
  } else if (
    prevMirror &&
    nextMirror &&
    !sameContent(prevMirror, nextMirror) &&
    // When the new mirror also disagrees with validation-key.txt, the mismatch warning below already covers it.
    !(nextKey && typeof nextKey.content === 'string' && typeof nextMirror.content === 'string' && !sameContent(nextKey, nextMirror))
  ) {
    regressions.push({
      id: 'pi-app-validation-changed',
      severity: 'warning',
      title: 'pi-app-validation.txt changed',
      detail: 'The contents of pi-app-validation.txt differ between the two versions. If this was not intentional, a check that reads /pi-app-validation.txt can fail.',
      fix: 'Check that pi-app-validation.txt still holds the key from your Pi Developer Portal listing.',
    });
  }
  if (nextKey && nextMirror && typeof nextKey.content === 'string' && typeof nextMirror.content === 'string' && !sameContent(nextKey, nextMirror)) {
    regressions.push({
      id: 'validation-files-differ',
      severity: 'warning',
      title: 'validation-key.txt and pi-app-validation.txt do not match',
      detail: 'The new version has both files, but their contents are different. Cherri publishes them as the same key, so one of the two addresses can serve the wrong value.',
      fix: 'Make pi-app-validation.txt an exact copy of validation-key.txt, using the key from your Pi Developer Portal listing.',
    });
  } else if (!prevMirror && nextMirror) {
    base.improvements.push('pi-app-validation.txt added.');
  }

  const removedPages = base.removed.filter((c) => /\.html?$/i.test(c.path));
  if (removedPages.length > 0) {
    regressions.push({
      id: 'pages-removed',
      severity: 'warning',
      title: plural(removedPages.length, 'page') + ' removed',
      detail: 'These pages were in the previous version but not the new one: ' + removedPages.slice(0, 8).map((c) => c.path).join(', ') + (removedPages.length > 8 ? ', …' : '') + '. Links to them will stop working.',
      fix: 'If the removal was not intentional, add the pages back. Otherwise update links and menus that pointed to them.',
    });
  }

  const beforeBroken = brokenKeys(prevU.files);
  const afterBroken = brokenKeys(nextU.files);
  const newBroken = Array.from(afterBroken.entries()).filter(([k]) => !beforeBroken.has(k)).map(([, v]) => v);
  if (newBroken.length > 0) {
    regressions.push({
      id: 'new-broken-links',
      severity: 'warning',
      title: plural(newBroken.length, 'link') + ' broke in the new version',
      detail: newBroken.slice(0, 6).join(' ') + (newBroken.length > 6 ? ' And ' + (newBroken.length - 6) + ' more.' : ''),
      fix: 'Fix the path or add the missing file, then compare again. The Missing Asset & Broken Link Map below lists every broken link.',
    });
  }
  const fixedBroken = Array.from(beforeBroken.keys()).filter((k) => !afterBroken.has(k)).length;
  if (fixedBroken > 0) base.improvements.push(plural(fixedBroken, 'broken link') + ' from the previous version ' + (fixedBroken === 1 ? 'is' : 'are') + ' fixed.');

  if (prevIndex && nextIndex && typeof prevIndex.content === 'string' && typeof nextIndex.content === 'string') {
    const prevSocial = readSocialPreviewTags(prevIndex.content);
    const nextSocial = readSocialPreviewTags(nextIndex.content);
    const lost = SOCIAL_TAGS.filter((t) => prevSocial[t.key] && !nextSocial[t.key]).map((t) => t.key);
    if (lost.length > 0) {
      regressions.push({
        id: 'social-preview-removed',
        severity: 'warning',
        title: 'Social preview tags were removed from index.html',
        detail: 'The previous version had ' + lost.join(', ') + ', but the new version does not. Links shared in Pi chats or social apps can show a blank title or no image.',
        fix: 'Paste these tags back inside <head> in index.html:',
        snippet: socialPreviewSnippet(prevSocial, lost),
      });
    }
    const gained = SOCIAL_TAGS.filter((t) => !prevSocial[t.key] && nextSocial[t.key]).map((t) => t.key);
    if (gained.length > 0) base.improvements.push('Social preview tags added: ' + gained.join(', ') + '.');
    const prevViewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(prevIndex.content);
    const nextViewport = /<meta[^>]+name\s*=\s*["']?viewport/i.test(nextIndex.content);
    if (prevViewport && !nextViewport) {
      regressions.push({
        id: 'viewport-removed',
        severity: 'warning',
        title: 'The mobile viewport tag was removed from index.html',
        detail: 'Without <meta name="viewport">, phones including Pi Browser can show the page zoomed out like a desktop site.',
        fix: 'Paste this inside <head> in index.html:',
        snippet: '<meta name="viewport" content="width=device-width, initial-scale=1" />',
      });
    }
  }

  const prevFrame = framingBlockers(previous);
  const nextFrame = framingBlockers(next);
  const newFrame = nextFrame.filter((f) => !prevFrame.includes(f));
  if (newFrame.length > 0) {
    regressions.push({
      id: 'framing-blocked',
      severity: 'warning',
      title: 'The new version refuses to be embedded',
      detail: newFrame.join('; ') + '. Pages that refuse embedding can show blank inside Pi Browser or Cherri previews.',
      fix: 'Remove the new X-Frame-Options rule, or allow Pi origins in frame-ancestors, unless blocking embeds is intentional.',
    });
  }

  const newSecrets = base.added.filter((c) => c.secret);
  if (newSecrets.length > 0) {
    regressions.push({
      id: 'secret-files-added',
      severity: 'blocker',
      title: plural(newSecrets.length, 'secret file') + ' added in the new version',
      detail: 'New secret files: ' + newSecrets.map((c) => c.path).join(', ') + '. Publishing them would expose credentials.',
      fix: 'Remove these files from the new version before you deploy.',
    });
  }

  if (prevU.removed || nextU.removed) {
    base.notes.push(
      'Ignored the wrapping folder ' +
        [prevU.removed && '"' + prevU.removed + '/" in the previous version', nextU.removed && '"' + nextU.removed + '/" in the new version']
          .filter(Boolean)
          .join(' and ') +
        ' so matching files line up.',
    );
  }
  const sizeOnly = [...next.values()].filter((f) => typeof f.content !== 'string' && !TEXT_COMPARE.test(f.path)).length;
  if (sizeOnly > 0) base.notes.push(plural(sizeOnly, 'image or other non-text file') + ' compared by file size only.');
  const largeText = new Set<string>();
  for (const files of [previous, next]) {
    for (const [path, file] of files) {
      if (typeof file.content === 'string' || !TEXT_COMPARE.test(path)) continue;
      if (typeof file.size === 'number' && file.size > 2 * 1024 * 1024) largeText.add(path.toLowerCase());
    }
  }
  if (largeText.size > 0) {
    base.notes.push(plural(largeText.size, 'text file') + ' over 2 MB compared by file size only.');
  }

  const totalChanges = base.added.length + base.removed.length + base.changed.length;
  const changeText = totalChanges === 0
    ? 'Both versions contain the same ' + plural(next.size, 'file') + '.'
    : plural(base.changed.length, 'file') + ' changed, ' + base.added.length + ' added, ' + base.removed.length + ' removed, ' + unchanged + ' unchanged.';

  if (regressions.length > 0) {
    const blockers = regressions.filter((r) => r.severity === 'blocker').length;
    return {
      ...base,
      status: 'regression',
      headline: blockers > 0 ? 'Do not publish yet: the new version breaks something' : 'The new version may break something that worked before',
      summary: changeText + ' ' + plural(regressions.length, 'problem') + ' found in the new version.',
    };
  }
  if (totalChanges === 0) {
    return { ...base, status: 'identical', headline: 'No differences found', summary: changeText };
  }
  return {
    ...base,
    status: 'changed',
    headline: 'Changes found, nothing that worked before is broken',
    summary: changeText,
  };
}

/** Plain-text report that can be copied or downloaded. Lists paths only, never file contents. */
export function versionCompareReportText(report: VersionCompareReport, labels: { previous: string; next: string }): string {
  const lines: string[] = [];
  lines.push('Cherri Hosting: site version comparison');
  lines.push('Previous version: ' + (labels.previous || 'previous'));
  lines.push('New version: ' + (labels.next || 'new'));
  lines.push('');
  lines.push(report.headline);
  lines.push(report.summary);
  if (report.regressions.length > 0) {
    lines.push('');
    lines.push('Problems in the new version:');
    for (const r of report.regressions) {
      lines.push('- [' + (r.severity === 'blocker' ? 'Blocker' : 'Warning') + '] ' + r.title);
      lines.push('  ' + r.detail);
      lines.push('  Fix: ' + r.fix);
      if (r.snippet) for (const s of r.snippet.split('\n')) lines.push('    ' + s);
    }
  }
  if (report.improvements.length > 0) {
    lines.push('');
    lines.push('Improvements:');
    for (const i of report.improvements) lines.push('- ' + i);
  }
  const section = (title: string, list: VersionFileChange[]) => {
    if (list.length === 0) return;
    lines.push('');
    lines.push(title + ' (' + list.length + '):');
    for (const c of list.slice(0, 200)) lines.push('- ' + c.path);
    if (list.length > 200) lines.push('- … and ' + (list.length - 200) + ' more');
  };
  section('Changed files', report.changed);
  section('Added files', report.added);
  section('Removed files', report.removed);
  if (report.notes.length > 0) {
    lines.push('');
    for (const n of report.notes) lines.push('Note: ' + n);
  }
  lines.push('');
  lines.push('Checked in your browser by Cherri Hosting. Files were not uploaded.');
  return lines.join('\n');
}

export const SAMPLE_PREVIOUS_VERSION: VersionFile[] = [
  {
    path: 'my-site/index.html',
    content: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><meta property="og:title" content="Sunrise Bakery" /><meta property="og:description" content="Fresh bread every morning" /><meta property="og:image" content="https://sunrise.pages.dev/img/cover.png" /><link rel="stylesheet" href="css/style.css" /></head><body><img src="img/logo.png" alt="Logo" /><a href="menu.html">Menu</a></body></html>',
  },
  { path: 'my-site/menu.html', content: '<!doctype html><html><head><link rel="stylesheet" href="css/style.css" /></head><body>Menu</body></html>' },
  { path: 'my-site/css/style.css', content: 'body { background: #fff; }' },
  { path: 'my-site/img/logo.png', size: 4200 },
  { path: 'my-site/img/cover.png', size: 18200 },
  { path: 'my-site/validation-key.txt', content: 'sample-validation-key' },
];

export const SAMPLE_NEXT_VERSION: VersionFile[] = [
  {
    path: 'index.html',
    content: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /><link rel="stylesheet" href="css/style.css" /></head><body><img src="img/Logo.png" alt="Logo" /><a href="menu.html">Menu</a><a href="contact.html">Contact</a></body></html>',
  },
  { path: 'contact.html', content: '<!doctype html><html><head><link rel="stylesheet" href="css/style.css" /></head><body>Contact</body></html>' },
  { path: 'css/style.css', content: 'body { background: #fafafa; }' },
  { path: 'img/logo.png', size: 4600 },
  { path: 'img/cover.png', size: 18200 },
];
