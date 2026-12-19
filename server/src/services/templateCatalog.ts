/**
 * Starter template catalog.
 *
 * Templates live as real HTML/CSS/JS folders under server/templates/. This
 * module loads those files, builds catalog metadata, and inlines CSS/JS so a
 * preview iframe can render a template from a single HTML document.
 */

import fs from 'fs';
import path from 'path';
import { DeployFile, getMimeType, shouldIgnoreFile } from '../utils/deployFiles';

export type TemplateCategory = 'commerce' | 'personal' | 'launch' | 'docs';

export interface TemplatePreviewConfig {
  entryPoint: string;
  mobileWidth: number;
  desktopWidth: number;
  background: string;
}

export interface TemplateMeta {
  id: string;
  slug: string;
  name: string;
  category: TemplateCategory;
  description: string;
  tags: string[];
  fileCount: number;
  previewHtml: string;
  previewConfig: TemplatePreviewConfig;
}

interface TemplateDefinition {
  id: string;
  slug: string;
  name: string;
  category: TemplateCategory;
  description: string;
  tags: string[];
  previewConfig: Omit<TemplatePreviewConfig, 'entryPoint'>;
}

const DEFINITIONS: TemplateDefinition[] = [
  {
    id: 'pi-storefront',
    slug: 'pi-storefront',
    name: 'Pi Storefront',
    category: 'commerce',
    description:
      'A mobile product catalog with a working cart and a Pi checkout panel you can wire to Pi Payments.',
    tags: ['store', 'pi-checkout', 'catalog', 'mobile'],
    previewConfig: { mobileWidth: 375, desktopWidth: 960, background: '#f6efe6' },
  },
  {
    id: 'portfolio',
    slug: 'portfolio',
    name: 'Portfolio',
    category: 'personal',
    description:
      'A personal showcase with project cards, a short bio, and a contact call to action.',
    tags: ['portfolio', 'projects', 'contact'],
    previewConfig: { mobileWidth: 375, desktopWidth: 960, background: '#10141c' },
  },
  {
    id: 'link-in-bio',
    slug: 'link-in-bio',
    name: 'Link-in-Bio',
    category: 'personal',
    description:
      'A mobile-first links hub with a profile header, social buttons, and a featured Pi app card.',
    tags: ['links', 'profile', 'mobile', 'pi-app'],
    previewConfig: { mobileWidth: 375, desktopWidth: 720, background: '#2a1814' },
  },
  {
    id: 'waitlist',
    slug: 'waitlist',
    name: 'Waitlist',
    category: 'launch',
    description:
      'A product launch page with email or Pi username signup and a short feature preview.',
    tags: ['waitlist', 'launch', 'signup'],
    previewConfig: { mobileWidth: 375, desktopWidth: 800, background: '#0e1412' },
  },
  {
    id: 'docs',
    slug: 'docs',
    name: 'Docs',
    category: 'docs',
    description:
      'A documentation site with sidebar navigation, code blocks, and a client-side search filter.',
    tags: ['docs', 'sidebar', 'search', 'code'],
    previewConfig: { mobileWidth: 375, desktopWidth: 1024, background: '#f4f1ea' },
  },
];

function templatesRoot(): string {
  const candidates = [
    path.join(__dirname, '..', '..', 'templates'),
    path.join(__dirname, '..', 'templates'),
    path.join(process.cwd(), 'templates'),
    path.join(process.cwd(), 'server', 'templates'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error('Template files are missing from the server.');
}

function readTemplateFiles(slug: string): DeployFile[] {
  const dir = path.join(templatesRoot(), slug);
  if (!fs.existsSync(dir)) {
    throw new Error(`Template folder not found: ${slug}`);
  }

  const files: DeployFile[] = [];
  const walk = (current: string, prefix: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (shouldIgnoreFile(rel)) continue;
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full, rel);
        continue;
      }
      files.push({
        path: rel.replace(/\\/g, '/'),
        buffer: fs.readFileSync(full),
        mimeType: getMimeType(rel),
      });
    }
  };
  walk(dir, '');
  files.sort((a, b) => a.path.localeCompare(b.path));
  return files;
}

function fileText(files: DeployFile[], filePath: string): string {
  const file = files.find((f) => f.path === filePath);
  return file ? file.buffer.toString('utf8') : '';
}

/**
 * Inline local CSS/JS so a sandboxed iframe can render the template without
 * extra asset requests. Remote URLs are left untouched.
 */
export function inlinePreviewHtml(files: DeployFile[], entryPoint = 'index.html'): string {
  let html = fileText(files, entryPoint);
  if (!html) return '';

  html = html.replace(
    /<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi,
    (tag) => {
      const hrefMatch = tag.match(/href=["']([^"']+)["']/i);
      const href = hrefMatch?.[1] ?? '';
      if (!href || /^https?:\/\//i.test(href) || href.startsWith('//')) return tag;
      const css = fileText(files, href.replace(/^\.\//, ''));
      return css ? `<style>\n${css}\n</style>` : tag;
    },
  );

  html = html.replace(
    /<script\b[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    (tag, src: string) => {
      if (!src || /^https?:\/\//i.test(src) || src.startsWith('//')) return tag;
      const js = fileText(files, src.replace(/^\.\//, ''));
      return js ? `<script>\n${js}\n</script>` : tag;
    },
  );

  return html;
}

function toMeta(def: TemplateDefinition): TemplateMeta {
  const files = readTemplateFiles(def.slug);
  return {
    id: def.id,
    slug: def.slug,
    name: def.name,
    category: def.category,
    description: def.description,
    tags: def.tags,
    fileCount: files.length,
    previewHtml: inlinePreviewHtml(files),
    previewConfig: {
      entryPoint: 'index.html',
      ...def.previewConfig,
    },
  };
}

export function listTemplates(): TemplateMeta[] {
  return DEFINITIONS.map(toMeta);
}

export function getTemplate(idOrSlug: string): TemplateMeta | null {
  const def = DEFINITIONS.find((d) => d.id === idOrSlug || d.slug === idOrSlug);
  return def ? toMeta(def) : null;
}

export function getTemplateFiles(idOrSlug: string): DeployFile[] | null {
  const def = DEFINITIONS.find((d) => d.id === idOrSlug || d.slug === idOrSlug);
  if (!def) return null;
  return readTemplateFiles(def.slug);
}

export function getTemplatePreviewHtml(idOrSlug: string): string | null {
  const template = getTemplate(idOrSlug);
  return template ? template.previewHtml : null;
}
