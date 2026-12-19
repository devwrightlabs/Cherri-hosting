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

export const TEMPLATE_CATEGORIES: Array<{ id: 'all' | TemplateCategory; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'commerce', label: 'Commerce' },
  { id: 'personal', label: 'Personal' },
  { id: 'launch', label: 'Launch' },
  { id: 'docs', label: 'Docs' },
];

export function filterTemplates(
  templates: TemplateMeta[],
  category: 'all' | TemplateCategory,
): TemplateMeta[] {
  if (category === 'all') return templates;
  return templates.filter((t) => t.category === category);
}

export function templatePreviewPath(id: string): string {
  return `/api/templates/${id}/preview`;
}
