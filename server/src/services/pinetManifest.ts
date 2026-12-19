/**
 * PiNet metadata for a hosted Cherri project or provider site.
 */

import { DEVELOP_PI_URL } from './hostedUrls';

export type ValidationKeyStatus = 'SET' | 'UNSET';

export interface PinetManifestInput {
  id: string;
  title: string;
  description: string | null;
  iconUrl: string | null;
  previewUrl: string | null;
  liveUrl: string | null;
  hostedUrl: string;
  validationKeyUrl: string;
  validationKeySet: boolean;
}

export interface PinetManifest {
  id: string;
  title: string;
  description: string;
  icon: string | null;
  previewUrl: string | null;
  liveUrl: string | null;
  hostedUrl: string;
  validationKeyUrl: string;
  validationKeyStatus: ValidationKeyStatus;
  developPiUrl: string;
  openGraph: {
    title: string;
    description: string;
    url: string;
    image: string | null;
    type: 'website';
  };
}

export function buildPinetManifest(input: PinetManifestInput): PinetManifest {
  const description =
    input.description?.trim() ||
    `${input.title} hosted on Cherri. Paste the hosted URL into develop.pi to verify ownership.`;
  return {
    id: input.id,
    title: input.title,
    description,
    icon: input.iconUrl,
    previewUrl: input.previewUrl,
    liveUrl: input.liveUrl,
    hostedUrl: input.hostedUrl,
    validationKeyUrl: input.validationKeyUrl,
    validationKeyStatus: input.validationKeySet ? 'SET' : 'UNSET',
    developPiUrl: DEVELOP_PI_URL,
    openGraph: {
      title: input.title,
      description,
      url: input.liveUrl || input.hostedUrl,
      image: input.iconUrl,
      type: 'website',
    },
  };
}

export function pinetManifestHtml(manifest: PinetManifest): string {
  const ogImage = manifest.openGraph.image
    ? `<meta property="og:image" content="${escapeHtml(manifest.openGraph.image)}" />`
    : '';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(manifest.title)}</title>
    <meta name="description" content="${escapeHtml(manifest.description)}" />
    <meta property="og:title" content="${escapeHtml(manifest.openGraph.title)}" />
    <meta property="og:description" content="${escapeHtml(manifest.openGraph.description)}" />
    <meta property="og:url" content="${escapeHtml(manifest.openGraph.url)}" />
    <meta property="og:type" content="website" />
    ${ogImage}
    <link rel="manifest" href="./.well-known/pinet-manifest.json" />
  </head>
  <body>
    <h1>${escapeHtml(manifest.title)}</h1>
    <p>${escapeHtml(manifest.description)}</p>
  </body>
</html>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
