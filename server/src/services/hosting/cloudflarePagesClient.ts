/**
 * Cloudflare Pages Direct Upload client.
 *
 * Used only when CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, and
 * CLOUDFLARE_PAGES_PROJECT are set. Tests inject a fake client instead of
 * calling the live API. This module never creates remote resources unless
 * those env vars are present AND deploy() is invoked.
 */
import crypto from 'node:crypto';
import axios from 'axios';
import FormData from 'form-data';
import type { DeployBundle, PagesDeployClient } from './types';

const CF_API = 'https://api.cloudflare.com/client/v4';

function pagesHash(buffer: Buffer, filePath: string): string {
  const ext = filePath.includes('.') ? filePath.split('.').pop() ?? '' : '';
  return crypto
    .createHash('sha256')
    .update(buffer.toString('base64') + ext)
    .digest('hex')
    .slice(0, 32);
}

export class LiveCloudflarePagesClient implements PagesDeployClient {
  constructor(
    private readonly accountId: string,
    private readonly apiToken: string,
    private readonly projectName: string,
  ) {}

  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.apiToken}` };
  }

  async deploy(
    bundle: DeployBundle,
    versionNumber: number,
  ): Promise<{ deploymentId: string; previewUrl: string }> {
    await this.ensureProject();

    const tokenRes = await axios.get<{ result: { jwt: string } }>(
      `${CF_API}/accounts/${this.accountId}/pages/projects/${this.projectName}/upload-token`,
      { headers: this.headers() },
    );
    const jwt = tokenRes.data.result.jwt;

    const manifest: Record<string, string> = {};
    const byHash = new Map<string, { buffer: Buffer; mimeType: string }>();
    for (const file of bundle.files) {
      const hash = pagesHash(file.buffer, file.path);
      const key = `/${file.path.replace(/^\/+/, '')}`;
      manifest[key] = hash;
      byHash.set(hash, { buffer: file.buffer, mimeType: file.mimeType });
    }

    const missingRes = await axios.post<{ result: string[] }>(
      `${CF_API}/pages/assets/check-missing`,
      { hashes: [...byHash.keys()] },
      { headers: { Authorization: `Bearer ${jwt}` } },
    );
    const missing = missingRes.data.result ?? [];

    if (missing.length > 0) {
      const payload = missing.map((hash) => {
        const file = byHash.get(hash);
        if (!file) throw new Error(`Missing local bytes for Pages hash ${hash}`);
        return {
          key: hash,
          value: file.buffer.toString('base64'),
          metadata: { contentType: file.mimeType },
          base64: true,
        };
      });
      await axios.post(`${CF_API}/pages/assets/upload`, payload, {
        headers: {
          Authorization: `Bearer ${jwt}`,
          'Content-Type': 'application/json',
        },
      });
      await axios.post(
        `${CF_API}/pages/assets/upsert-hashes`,
        { hashes: missing },
        { headers: { Authorization: `Bearer ${jwt}` } },
      );
    }

    const form = new FormData();
    form.append('manifest', JSON.stringify(manifest));
    form.append('branch', `v${versionNumber}`);

    const deployRes = await axios.post<{
      result: { id: string; url?: string; aliases?: string[] };
    }>(
      `${CF_API}/accounts/${this.accountId}/pages/projects/${this.projectName}/deployments`,
      form,
      { headers: { ...this.headers(), ...form.getHeaders() } },
    );

    const deploymentId = deployRes.data.result.id;
    const previewUrl =
      deployRes.data.result.url ||
      deployRes.data.result.aliases?.[0] ||
      `https://${this.projectName}.pages.dev`;
    return { deploymentId, previewUrl };
  }

  async rollback(deploymentId: string): Promise<{ previewUrl: string }> {
    const res = await axios.post<{ result: { url?: string } }>(
      `${CF_API}/accounts/${this.accountId}/pages/projects/${this.projectName}/deployments/${deploymentId}/rollback`,
      {},
      { headers: this.headers() },
    );
    return {
      previewUrl: res.data.result?.url || `https://${this.projectName}.pages.dev`,
    };
  }

  private async ensureProject(): Promise<void> {
    try {
      await axios.get(
        `${CF_API}/accounts/${this.accountId}/pages/projects/${this.projectName}`,
        { headers: this.headers() },
      );
    } catch (err) {
      if (!axios.isAxiosError(err) || err.response?.status !== 404) throw err;
      await axios.post(
        `${CF_API}/accounts/${this.accountId}/pages/projects`,
        { name: this.projectName, production_branch: 'main' },
        { headers: this.headers() },
      );
    }
  }
}

export function livePagesClientFromEnv(): LiveCloudflarePagesClient | null {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  const projectName = process.env.CLOUDFLARE_PAGES_PROJECT?.trim();
  if (!accountId || !apiToken || !projectName) return null;
  return new LiveCloudflarePagesClient(accountId, apiToken, projectName);
}
