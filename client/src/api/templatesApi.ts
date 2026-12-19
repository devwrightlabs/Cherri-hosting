import { apiClient } from '../lib/api';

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

export interface TemplateDeployResult {
  project: { id: string; name: string };
  template: { id: string; slug: string; name: string };
  stage: {
    stageId: string;
    previewPath: string;
    entryPoint: string;
    fileCount: number;
    totalBytes: number;
  };
  hosting: {
    primary: string;
    staged: boolean;
    ipfs: {
      requested: boolean;
      pinned: boolean;
      started: boolean;
      reason: string | null;
    };
  };
  deployment: { id: string; status: string } | null;
}

export const templatesApi = {
  list: () => apiClient.get<{ templates: TemplateMeta[] }>('/templates'),
  previewUrl: (id: string) => `/api/templates/${id}/preview`,
  deploy: (
    id: string,
    body: {
      name: string;
      pinToIpfs?: boolean;
      attestation?: { agreed: boolean; termsVersion: string };
    },
  ) => apiClient.post<TemplateDeployResult>(`/templates/${id}/deploy`, body),
};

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
