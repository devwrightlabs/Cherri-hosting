/**
 * Pi-native full-stack starter catalog.
 *
 * Bundles live on disk under server/src/templates/fullstack/<slug>/. The loader
 * reads them from source in dev (tsx) and from dist after `npm run build`
 * copies the non-TS files next to the compiled service.
 */

import fs from 'fs';
import path from 'path';
import { getMimeType, type DeployFile } from '../utils/deployFiles';

export const FULLSTACK_STACK_BADGES = [
  'Cloudflare Worker',
  'D1 DB',
  'Pi Auth',
  'Pi Payments',
] as const;

export type FullstackSlug =
  | 'pi-storefront'
  | 'pi-booking'
  | 'pi-community'
  | 'pi-gateway-checkout';

export interface FullstackTemplateMeta {
  slug: FullstackSlug;
  name: string;
  summary: string;
  tables: string[];
}

export interface FullstackFileManifestEntry {
  path: string;
  bytes: number;
}

export interface FullstackTemplateCard extends FullstackTemplateMeta {
  badges: readonly string[];
  schemaPreview: string;
  files: FullstackFileManifestEntry[];
}

const CATALOG: FullstackTemplateMeta[] = [
  {
    slug: 'pi-storefront',
    name: 'Pi Storefront Full-Stack',
    summary: 'Product catalog, cart, D1 orders, Pi sign-in, and U2A checkout.',
    tables: ['products', 'orders'],
  },
  {
    slug: 'pi-booking',
    name: 'Pi Booking Page Full-Stack',
    summary: 'Service slots, availability calendar, D1 bookings, and Pi deposits.',
    tables: ['services', 'bookings'],
  },
  {
    slug: 'pi-community',
    name: 'Pi Community Hub Full-Stack',
    summary: 'Member posts, replies, upvotes, verified @username, and a Pi tip jar.',
    tables: ['posts', 'comments', 'members'],
  },
  {
    slug: 'pi-gateway-checkout',
    name: 'Pi Gateway Checkout Starter',
    summary: 'Merchant checkout, order status API, D1 sessions, and verified Pi completion.',
    tables: ['checkout_sessions', 'payments'],
  },
];

const SLUGS = new Set<string>(CATALOG.map((t) => t.slug));

export function isFullstackSlug(value: string): value is FullstackSlug {
  return SLUGS.has(value);
}

function candidateRoots(): string[] {
  return [
    path.join(__dirname, '..', 'templates', 'fullstack'),
    path.join(__dirname, '..', '..', 'src', 'templates', 'fullstack'),
    path.join(process.cwd(), 'src', 'templates', 'fullstack'),
    path.join(process.cwd(), 'server', 'src', 'templates', 'fullstack'),
  ];
}

export function fullstackTemplatesRoot(): string {
  for (const root of candidateRoots()) {
    if (fs.existsSync(root)) return root;
  }
  throw new Error('Full-stack template directory is missing');
}

function walkFiles(dir: string, prefix = ''): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(full, rel));
    else files.push(rel);
  }
  return files.sort();
}

export function templateDir(slug: FullstackSlug): string {
  return path.join(fullstackTemplatesRoot(), slug);
}

export function readTemplateFile(slug: FullstackSlug, relativePath: string): string {
  return fs.readFileSync(path.join(templateDir(slug), relativePath), 'utf8');
}

export function listTemplateFiles(slug: FullstackSlug): FullstackFileManifestEntry[] {
  const dir = templateDir(slug);
  return walkFiles(dir).map((rel) => ({
    path: rel,
    bytes: fs.statSync(path.join(dir, rel)).size,
  }));
}

export function schemaPreview(slug: FullstackSlug): string {
  return readTemplateFile(slug, 'schema.sql').trim();
}

export function listFullstackTemplates(): FullstackTemplateCard[] {
  return CATALOG.map((meta) => ({
    ...meta,
    badges: FULLSTACK_STACK_BADGES,
    schemaPreview: schemaPreview(meta.slug),
    files: listTemplateFiles(meta.slug),
  }));
}

export function getFullstackTemplate(slug: string): FullstackTemplateCard | null {
  if (!isFullstackSlug(slug)) return null;
  return listFullstackTemplates().find((t) => t.slug === slug) ?? null;
}

function mimeFor(filePath: string): string {
  if (filePath.endsWith('.sql')) return 'application/sql';
  if (filePath.endsWith('.jsonc')) return 'application/json';
  if (filePath.endsWith('_headers') || filePath.endsWith('/_headers')) return 'text/plain';
  return getMimeType(filePath);
}

/**
 * Files staged into a Cherri project. Root index.html / css / js make the
 * existing static preview pipeline work; the original Worker layout is kept
 * so the scaffold is a complete Cloudflare project.
 */
export function loadScaffoldFiles(slug: FullstackSlug): DeployFile[] {
  const dir = templateDir(slug);
  const files: DeployFile[] = [];
  for (const rel of walkFiles(dir)) {
    const buffer = fs.readFileSync(path.join(dir, rel));
    files.push({ path: rel, buffer, mimeType: mimeFor(rel) });
  }

  const existing = new Set(files.map((f) => f.path));
  const publicIndex = files.find((f) => f.path === 'public/index.html');
  const publicCss = files.find((f) => f.path === 'public/styles.css');
  const publicJs = files.find((f) => f.path === 'public/app.js');
  if (publicIndex && !existing.has('index.html')) {
    files.push({ path: 'index.html', buffer: publicIndex.buffer, mimeType: 'text/html' });
  }
  if (publicCss && !existing.has('styles.css')) {
    files.push({ path: 'styles.css', buffer: publicCss.buffer, mimeType: 'text/css' });
  }
  if (publicJs && !existing.has('app.js')) {
    files.push({ path: 'app.js', buffer: publicJs.buffer, mimeType: 'application/javascript' });
  }
  return files;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Interactive preview HTML with CSS/JS inlined so the Cherri iframe can render
 * the starter without a Worker. Live /api calls fall back to the demo data
 * already in each template's app.js.
 */
export function buildPreviewHtml(slug: FullstackSlug): string {
  const html = readTemplateFile(slug, 'public/index.html');
  const css = readTemplateFile(slug, 'public/styles.css');
  const js = readTemplateFile(slug, 'public/app.js');
  const previewBanner =
    '<div class="banner">Interactive preview. Sign-in and Pi payments run after you deploy the Worker.</div>';

  return html
    .replace('<link rel="stylesheet" href="./styles.css" />', `<style>${css}</style>`)
    .replace(
      '<script src="./app.js"></script>',
      `<script>window.__CHERRI_PREVIEW__ = true;</script><script>${js}</script>`,
    )
    .replace('<main class="app">', `<main class="app">${previewBanner}`)
    .replace('<title>', `<title>Preview · `)
    .replace(
      '</head>',
      `<meta name="cherri-preview" content="${escapeHtml(slug)}" /></head>`,
    );
}
