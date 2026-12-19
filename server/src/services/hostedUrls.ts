/**
 * Public hosted URLs for a Cherri project or provider site.
 *
 * develop.pi verifies ownership by fetching `{appUrl}/validation-key.txt`.
 * Serving that file from `/hosted/:id/validation-key.txt` means a developer
 * can paste the Cherri hosted URL into the Pi Developer Portal today, with
 * no Pi Core Team DNS permission.
 */

export function publicBaseUrl(reqHost?: string, reqProto?: string): string {
  const configured = process.env.PUBLIC_BASE_URL?.trim().replace(/\/$/, '');
  if (configured) return configured;
  if (reqHost) {
    const proto = reqProto && reqProto.length > 0 ? reqProto : 'https';
    return `${proto}://${reqHost}`;
  }
  const port = process.env.PORT ?? '4000';
  return `http://localhost:${port}`;
}

export function hostedSitePath(siteId: string): string {
  return `/hosted/${encodeURIComponent(siteId)}`;
}

export function hostedSiteUrl(siteId: string, baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, '')}${hostedSitePath(siteId)}/`;
}

export function hostedValidationKeyUrl(siteId: string, baseUrl: string): string {
  return `${hostedSiteUrl(siteId, baseUrl)}validation-key.txt`;
}

export function hostedManifestUrl(siteId: string, baseUrl: string): string {
  return `${hostedSiteUrl(siteId, baseUrl)}.well-known/pinet-manifest.json`;
}

export const DEVELOP_PI_URL = 'https://develop.pi';
