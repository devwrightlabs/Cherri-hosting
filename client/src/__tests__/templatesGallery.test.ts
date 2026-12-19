import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterTemplates,
  TEMPLATE_CATEGORIES,
  templatePreviewPath,
  type TemplateMeta,
} from '../api/templateGallery';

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
