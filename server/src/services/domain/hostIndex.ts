/**
 * Edge-router indexes for a reserved slug and its hostnames.
 *
 * The Cloudflare edge router resolves `slugs/{slug}.json` and
 * `hosts/{hostname}.json` to a project id, then serves that project's
 * active deployment. Writing these indexes does not publish DNS.
 */

import { prisma } from '../../utils/prismaClient';
import { createObjectStore } from '../hosting/r2ObjectStore';
import { hostIndexKey, slugIndexKey } from '../hosting/r2Keys';
import { pinetHostname } from './hostnames';

function publicHostSuffix(): string {
  return (process.env.PUBLIC_HOST_SUFFIX?.trim() || 'cherri.app').toLowerCase();
}

function slugHosts(slug: string): string[] {
  return [pinetHostname(slug), `${slug}.${publicHostSuffix()}`];
}

export async function publishSlugRoute(projectId: string, slug: string): Promise<void> {
  const store = createObjectStore();
  await store.put(
    slugIndexKey(slug),
    Buffer.from(JSON.stringify({ projectId })),
    'application/json',
  );
  for (const host of slugHosts(slug)) {
    await store.put(
      hostIndexKey(host),
      Buffer.from(JSON.stringify({ projectId, slug })),
      'application/json',
    );
  }
}

export async function removeSlugRoute(slug: string): Promise<void> {
  const store = createObjectStore();
  await store.delete(slugIndexKey(slug));
  for (const host of slugHosts(slug)) {
    await store.delete(hostIndexKey(host));
  }
}

export async function publishHostRoute(
  projectId: string,
  hostname: string,
  slug: string,
): Promise<void> {
  const store = createObjectStore();
  await store.put(
    hostIndexKey(hostname),
    Buffer.from(JSON.stringify({ projectId, slug })),
    'application/json',
  );
}

export async function removeHostRoute(hostname: string): Promise<void> {
  await createObjectStore().delete(hostIndexKey(hostname));
}

export async function hostingSlugForProject(projectId: string): Promise<string> {
  const row = await prisma.hostedSubdomain.findUnique({
    where: { projectId },
    select: { slug: true },
  });
  return row?.slug ?? projectId;
}
