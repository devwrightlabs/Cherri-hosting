import { describe, expect, it } from 'vitest';
import {
  filterTemplates,
  TEMPLATE_CATEGORIES,
  templatesApi,
  type TemplateMeta,
} from './templatesApi';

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

describe('template gallery helpers', () => {
  it('lists the category filter pills', () => {
    expect(TEMPLATE_CATEGORIES.map((c) => c.label)).toEqual([
      'All',
      'Commerce',
      'Personal',
      'Launch',
      'Docs',
    ]);
  });

  it('filters templates by category', () => {
    expect(filterTemplates(fixtures, 'all')).toHaveLength(2);
    expect(filterTemplates(fixtures, 'commerce').map((t) => t.id)).toEqual(['pi-storefront']);
    expect(filterTemplates(fixtures, 'docs').map((t) => t.id)).toEqual(['docs']);
    expect(filterTemplates(fixtures, 'launch')).toHaveLength(0);
  });

  it('builds the preview endpoint path', () => {
    expect(templatesApi.previewUrl('waitlist')).toBe('/api/templates/waitlist/preview');
  });
});
