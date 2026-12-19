import { apiClient } from '../lib/api';
import {
  templatePreviewPath,
  type TemplateMeta,
} from './templateGallery';

export type {
  TemplateCategory,
  TemplateMeta,
  TemplatePreviewConfig,
} from './templateGallery';
export {
  filterTemplates,
  TEMPLATE_CATEGORIES,
  templatePreviewPath,
} from './templateGallery';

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
  previewUrl: templatePreviewPath,
  deploy: (
    id: string,
    body: {
      name: string;
      ipfsAddon?: boolean;
      pinToIpfs?: boolean;
      attestation?: { agreed: boolean; termsVersion: string };
    },
  ) => apiClient.post<TemplateDeployResult>(`/templates/${id}/deploy`, body),
};
