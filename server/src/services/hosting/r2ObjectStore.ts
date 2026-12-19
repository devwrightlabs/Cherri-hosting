import fs from 'node:fs';
import path from 'node:path';
import axios from 'axios';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { hostedSitesRoot } from './localBundleStore';
import {
  activePointerKey,
  assertSafeId,
  objectKey,
  slugIndexKey,
  hostIndexKey,
  type ActivePointer,
} from './r2Keys';
import type { DeployFile } from '../../utils/deployFiles';

export interface StoredObject {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<StoredObject | null>;
  exists(key: string): Promise<boolean>;
  /** Idempotent. A missing key is not an error. */
  delete(key: string): Promise<void>;
}

function localRoot(): string {
  return path.join(hostedSitesRoot(), 'r2');
}

function localPathForKey(key: string): string {
  if (key.includes('..') || key.startsWith('/') || key.includes('\\')) {
    throw new Error('Refusing unsafe R2 key.');
  }
  const dest = path.join(localRoot(), key);
  const root = localRoot();
  if (!dest.startsWith(root + path.sep) && dest !== root) {
    throw new Error('R2 key escaped the local store.');
  }
  return dest;
}

export class LocalR2ObjectStore implements ObjectStore {
  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    const dest = localPathForKey(key);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
    fs.writeFileSync(`${dest}.content-type`, contentType);
  }

  async get(key: string): Promise<StoredObject | null> {
    const dest = localPathForKey(key);
    if (!fs.existsSync(dest) || !fs.statSync(dest).isFile()) return null;
    const contentType = fs.existsSync(`${dest}.content-type`)
      ? fs.readFileSync(`${dest}.content-type`, 'utf8')
      : 'application/octet-stream';
    return { key, body: fs.readFileSync(dest), contentType };
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    const dest = localPathForKey(key);
    fs.rmSync(dest, { force: true });
    fs.rmSync(`${dest}.content-type`, { force: true });
  }
}

export class S3R2ObjectStore implements ObjectStore {
  private readonly client: S3Client;

  constructor(
    accountId: string,
    accessKeyId: string,
    secretAccessKey: string,
    private readonly bucket: string,
  ) {
    this.client = new S3Client({
      region: 'auto',
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      const bytes = res.Body ? Buffer.from(await res.Body.transformToByteArray()) : Buffer.alloc(0);
      return {
        key,
        body: bytes,
        contentType: res.ContentType || 'application/octet-stream',
      };
    } catch (err) {
      const name = err && typeof err === 'object' && 'name' in err ? String(err.name) : '';
      const status =
        err && typeof err === 'object' && '$metadata' in err
          ? (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
          : undefined;
      if (name === 'NoSuchKey' || status === 404) return null;
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}

export class LiveR2ObjectStore implements ObjectStore {
  constructor(
    private readonly accountId: string,
    private readonly apiToken: string,
    private readonly bucket: string,
  ) {}

  private url(key: string): string {
    const encoded = key
      .split('/')
      .map((part) => encodeURIComponent(part))
      .join('/');
    return `https://api.cloudflare.com/client/v4/accounts/${this.accountId}/r2/buckets/${this.bucket}/objects/${encoded}`;
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await axios.put(this.url(key), body, {
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        'Content-Type': contentType,
      },
      maxBodyLength: Infinity,
    });
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const res = await axios.get<ArrayBuffer>(this.url(key), {
        headers: { Authorization: `Bearer ${this.apiToken}` },
        responseType: 'arraybuffer',
      });
      return {
        key,
        body: Buffer.from(res.data),
        contentType: String(res.headers['content-type'] ?? 'application/octet-stream'),
      };
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return null;
      throw err;
    }
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async delete(key: string): Promise<void> {
    try {
      await axios.delete(this.url(key), {
        headers: { Authorization: `Bearer ${this.apiToken}` },
      });
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 404) return;
      throw err;
    }
  }
}

export function r2AccessKeyId(): string {
  return (
    process.env.R2_ACCESS_KEY_ID?.trim() ||
    process.env.AWS_ACCESS_KEY_ID?.trim() ||
    ''
  );
}

export function r2SecretAccessKey(): string {
  return (
    process.env.R2_SECRET_ACCESS_KEY?.trim() ||
    process.env.AWS_SECRET_ACCESS_KEY?.trim() ||
    ''
  );
}

export function isLiveR2Configured(): boolean {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  if (!accountId || !bucket) return false;
  if (r2AccessKeyId() && r2SecretAccessKey()) return true;
  return Boolean(process.env.CLOUDFLARE_API_TOKEN?.trim());
}

export function createObjectStore(): ObjectStore {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const accessKeyId = r2AccessKeyId();
  const secretAccessKey = r2SecretAccessKey();
  if (accountId && bucket && accessKeyId && secretAccessKey) {
    return new S3R2ObjectStore(accountId, accessKeyId, secretAccessKey, bucket);
  }
  const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  if (accountId && bucket && apiToken) {
    return new LiveR2ObjectStore(accountId, apiToken, bucket);
  }
  return new LocalR2ObjectStore();
}

export async function uploadDeployBundle(opts: {
  store: ObjectStore;
  projectId: string;
  deployId: string;
  slug: string;
  files: DeployFile[];
}): Promise<{ size: number; prefix: string }> {
  const projectId = assertSafeId(opts.projectId, 'projectId');
  const deployId = assertSafeId(opts.deployId, 'deployId');
  assertSafeId(opts.slug, 'slug');
  let size = 0;
  for (const file of opts.files) {
    const key = objectKey(projectId, deployId, file.path);
    await opts.store.put(key, file.buffer, file.mimeType || 'application/octet-stream');
    size += file.buffer.length;
  }
  return { size, prefix: `projects/${projectId}/${deployId}` };
}

export async function writeActivePointer(
  store: ObjectStore,
  pointer: ActivePointer,
  customDomain?: string | null,
): Promise<void> {
  const body = Buffer.from(JSON.stringify(pointer));
  await store.put(activePointerKey(pointer.projectId), body, 'application/json');
  await store.put(
    slugIndexKey(pointer.slug),
    Buffer.from(JSON.stringify({ projectId: pointer.projectId })),
    'application/json',
  );
  if (customDomain?.trim()) {
    const host = customDomain.trim().toLowerCase();
    await store.put(
      hostIndexKey(host),
      Buffer.from(JSON.stringify({ projectId: pointer.projectId, slug: pointer.slug })),
      'application/json',
    );
  }
}

export async function readActivePointer(
  store: ObjectStore,
  projectId: string,
): Promise<ActivePointer | null> {
  const obj = await store.get(activePointerKey(projectId));
  if (!obj) return null;
  return JSON.parse(obj.body.toString('utf8')) as ActivePointer;
}

export async function readProjectIdForSlug(
  store: ObjectStore,
  slug: string,
): Promise<string | null> {
  const obj =
    (await store.get(slugIndexKey(slug))) ??
    (await store.get(`slugs/${slug}.json`));
  if (!obj) return null;
  const parsed = JSON.parse(obj.body.toString('utf8')) as { projectId?: string };
  return parsed.projectId ?? null;
}

export async function readProjectIdForHost(
  store: ObjectStore,
  hostname: string,
): Promise<string | null> {
  const obj = await store.get(hostIndexKey(hostname.toLowerCase()));
  if (!obj) return null;
  const parsed = JSON.parse(obj.body.toString('utf8')) as { projectId?: string };
  return parsed.projectId ?? null;
}
