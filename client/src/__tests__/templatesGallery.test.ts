import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  filterTemplates,
  TEMPLATE_CATEGORIES,
  templatePreviewPath,
  type TemplateMeta,
} from '../api/templateGallery';

const templatesPage = fs.readFileSync(
  path.join(__dirname, '..', '..', 'src/pages/Templates.tsx'),
  'utf8',
);

const fixtures: TemplateMeta[] = [
  {
    id: 'pi-storefront',
    slug: 'pi-storefront',
    name: 'Pi Storefront',
    category: 'commerce',
    description: 'Store',
    tags: ['store'],
    fileCount: 3,
    previewHtml: '<html></html>',
    previewConfig: { entryPoint: 'index.html', mobileWidth: 375, desktopWidth: 960, background: '#fff' },
  },
  {
    id: 'docs',
    slug: 'docs',
    name: 'Docs',
    category: 'docs',
    description: 'Docs',
    tags: ['docs'],
    fileCount: 3,
    previewHtml: '<html></html>',
    previewConfig: { entryPoint: 'index.html', mobileWidth: 375, desktopWidth: 1024, background: '#fff' },
  },
];

test('template gallery lists the category filter pills', () => {
  assert.deepEqual(
    TEMPLATE_CATEGORIES.map((c) => c.label),
    ['All', 'Commerce', 'Personal', 'Launch', 'Docs'],
  );
});

test('template gallery filters templates by category', () => {
  assert.equal(filterTemplates(fixtures, 'all').length, 2);
  assert.deepEqual(filterTemplates(fixtures, 'commerce').map((t) => t.id), ['pi-storefront']);
  assert.deepEqual(filterTemplates(fixtures, 'docs').map((t) => t.id), ['docs']);
  assert.equal(filterTemplates(fixtures, 'launch').length, 0);
});

test('template gallery builds the preview endpoint path', () => {
  assert.equal(templatePreviewPath('waitlist'), '/api/templates/waitlist/preview');
});

test('template preview iframe fills the padded wrapper without a hardcoded 375px width', () => {
  assert.equal(
    templatesPage.includes("width: viewport === 'mobile' ? 375 : '100%'"),
    false,
  );
  assert.match(templatesPage, /width:\s*'100%'/);
  assert.match(
    templatesPage,
    /maxWidth:\s*viewport === 'mobile' \? 375 : preview\.previewConfig\.desktopWidth/,
  );
  assert.match(templatesPage, /min-w-0/);
});

test('template deploy polling ignores stale responses after close, switch, or unmount', () => {
  assert.match(templatesPage, /useRef/);
  assert.match(templatesPage, /deployRunId|pollRunId|AbortController/);
  assert.match(templatesPage, /cancelled|aborted|runId !==|!== deployRun/);
});
