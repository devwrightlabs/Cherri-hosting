/**
 * Persistent subdomain reservations.
 *
 * Slugs live in Postgres (`HostedSubdomain`) with a unique constraint. Claiming
 * a slug also writes the deterministic PiNet route `{slug}.pinet.com`. Neither
 * step publishes DNS.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../../utils/prismaClient';
import {
  dnslinkForCid,
  isReservedSlug,
  isValidSlug,
  normalizeSlug,
  pinetHostname,
  pinetUrl,
  slugFromName,
} from '../domain/hostnames';
import { SubdomainError } from './errors';
import { publishSlugRoute, removeSlugRoute } from '../domain/hostIndex';

export interface SubdomainView {
  slug: string;
  hostname: string;
  url: string;
  projectId: string;
  createdAt: string;
}

export interface Availability {
  available: boolean;
  slug: string;
  hostname: string | null;
  alternatives: string[];
  reason?: string;
}

function isUniqueConflict(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

async function latestCid(projectId: string, db: Prisma.TransactionClient | typeof prisma): Promise<string | null> {
  const deployment = await db.deployment.findFirst({
    where: { projectId, status: 'ACTIVE', cid: { not: '' } },
    orderBy: { createdAt: 'desc' },
    select: { cid: true },
  });
  return deployment?.cid || null;
}

function viewOf(row: { slug: string; projectId: string; createdAt: Date }): SubdomainView {
  return {
    slug: row.slug,
    hostname: pinetHostname(row.slug),
    url: pinetUrl(row.slug),
    projectId: row.projectId,
    createdAt: row.createdAt.toISOString(),
  };
}

async function ensurePinetRoute(
  db: Prisma.TransactionClient,
  input: { projectId: string; userId: string; slug: string; cid: string | null },
): Promise<void> {
  const hostname = pinetHostname(input.slug);
  const dnslink = input.cid ? dnslinkForCid(input.cid) : null;
  const existing = await db.domainRoute.findUnique({ where: { hostname } });
  if (existing && existing.projectId !== input.projectId) {
    throw new SubdomainError('TAKEN', 'That PiNet name is already reserved.');
  }
  if (!existing) {
    await db.domainRoute.create({
      data: {
        hostname,
        kind: 'PINET',
        projectId: input.projectId,
        userId: input.userId,
        expectedCid: input.cid,
        dnslink,
      },
    });
    return;
  }
  const cidChanged = existing.expectedCid !== input.cid;
  await db.domainRoute.update({
    where: { hostname },
    data: {
      projectId: input.projectId,
      userId: input.userId,
      kind: 'PINET',
      expectedCid: input.cid,
      dnslink,
      ...(cidChanged
        ? { verificationStatus: 'UNCHECKED', verificationDetail: null, verifiedAt: null }
        : {}),
    },
  });
}

function assertSlug(slug: string): void {
  if (!isValidSlug(slug)) {
    throw new SubdomainError(
      'INVALID',
      'Subdomain must be 3–63 characters, using only letters, numbers, and single hyphens, and must start and end with a letter or number.',
    );
  }
  if (isReservedSlug(slug)) {
    throw new SubdomainError('RESERVED', `“${slug}” is reserved and cannot be claimed.`);
  }
}

async function slugTaken(slug: string, exceptProjectId?: string): Promise<boolean> {
  const row = await prisma.hostedSubdomain.findUnique({ where: { slug }, select: { projectId: true } });
  if (!row) return false;
  return row.projectId !== exceptProjectId;
}

/**
 * Reserve `slug` for a project the caller owns. Idempotent when the project
 * already has that slug. A different slug renames the reservation only when
 * the new slug is free; a collision leaves the previous slug in place.
 */
export async function claimSubdomain(input: {
  userId: string;
  projectId: string;
  slug?: string;
}): Promise<{ subdomain: SubdomainView; created: boolean }> {
  const requested = input.slug !== undefined ? normalizeSlug(input.slug) : undefined;
  if (requested !== undefined) assertSlug(requested);

  let previousSlug: string | null = null;
  try {
    const result = await prisma.$transaction(async (tx) => {
      const project = await tx.project.findFirst({
        where: { id: input.projectId, userId: input.userId },
        select: { id: true, name: true },
      });
      if (!project) {
        throw new SubdomainError('NOT_FOUND', 'Project not found.');
      }

      const existing = await tx.hostedSubdomain.findUnique({ where: { projectId: project.id } });
      const cid = await latestCid(project.id, tx);

      if (existing && (requested === undefined || requested === existing.slug)) {
        await ensurePinetRoute(tx, {
          projectId: project.id,
          userId: input.userId,
          slug: existing.slug,
          cid,
        });
        return { subdomain: viewOf(existing), created: false };
      }

      const slug = requested ?? await pickFreeSlug(tx, slugFromName(project.name));
      if (!requested) assertSlug(slug);

      if (existing) {
        previousSlug = existing.slug;
        const oldHost = pinetHostname(existing.slug);
        const updated = await tx.hostedSubdomain.update({
          where: { id: existing.id },
          data: { slug },
        });
        await tx.domainRoute.deleteMany({
          where: { projectId: project.id, kind: 'PINET', hostname: oldHost },
        });
        await ensurePinetRoute(tx, {
          projectId: project.id,
          userId: input.userId,
          slug,
          cid,
        });
        return { subdomain: viewOf(updated), created: false };
      }

      const created = await tx.hostedSubdomain.create({
        data: { slug, projectId: project.id, userId: input.userId },
      });
      await ensurePinetRoute(tx, {
        projectId: project.id,
        userId: input.userId,
        slug,
        cid,
      });
      return { subdomain: viewOf(created), created: true };
    });
    if (previousSlug && previousSlug !== result.subdomain.slug) {
      await removeSlugRoute(previousSlug);
    }
    await publishSlugRoute(input.projectId, result.subdomain.slug);
    return result;
  } catch (err) {
    if (isUniqueConflict(err)) {
      throw new SubdomainError('TAKEN', 'That subdomain is already reserved.');
    }
    throw err;
  }
}

async function pickFreeSlug(tx: Prisma.TransactionClient, base: string): Promise<string> {
  const root = isValidSlug(base) && !isReservedSlug(base) ? base : slugFromName(base);
  for (let i = 0; i < 30; i++) {
    const candidate = i === 0 ? root : `${root.slice(0, 58)}-${i + 1}`.replace(/-+$/g, '');
    if (!isValidSlug(candidate) || isReservedSlug(candidate)) continue;
    const taken = await tx.hostedSubdomain.findUnique({ where: { slug: candidate }, select: { id: true } });
    if (!taken) return candidate;
  }
  throw new SubdomainError('TAKEN', 'Could not find a free subdomain from the project name. Enter one yourself.');
}

export async function getSubdomainForProject(projectId: string, userId: string): Promise<SubdomainView> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true },
  });
  if (!project) throw new SubdomainError('NOT_FOUND', 'Project not found.');
  const row = await prisma.hostedSubdomain.findUnique({ where: { projectId } });
  if (!row) throw new SubdomainError('NOT_FOUND', 'This project has no subdomain yet.');
  if (row.userId !== userId) throw new SubdomainError('FORBIDDEN', 'You do not own this subdomain.');
  return viewOf(row);
}

export async function releaseSubdomain(projectId: string, userId: string): Promise<void> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { id: true },
  });
  if (!project) throw new SubdomainError('NOT_FOUND', 'Project not found.');
  const row = await prisma.hostedSubdomain.findUnique({ where: { projectId } });
  if (!row || row.userId !== userId) {
    throw new SubdomainError('NOT_FOUND', 'This project has no subdomain yet.');
  }
  await removeSlugRoute(row.slug);
  await prisma.$transaction([
    prisma.domainRoute.deleteMany({
      where: { projectId, kind: 'PINET', hostname: pinetHostname(row.slug) },
    }),
    prisma.hostedSubdomain.delete({ where: { id: row.id } }),
  ]);
}

export async function checkSlugAvailability(raw: string): Promise<Availability> {
  const slug = normalizeSlug(raw.replace(/\.pinet\.com$/i, '').replace(/\.pie$/i, ''));
  if (!isValidSlug(slug)) {
    throw new SubdomainError(
      'INVALID',
      'Subdomain must be 3–63 characters, using only letters, numbers, and single hyphens, and must start and end with a letter or number.',
    );
  }
  if (isReservedSlug(slug)) {
    const alternatives = await freeAlternatives(slug);
    return {
      available: false,
      slug,
      hostname: null,
      alternatives,
      reason: `“${slug}” is reserved.`,
    };
  }
  const taken = await slugTaken(slug);
  const alternatives = taken ? await freeAlternatives(slug) : [];
  return {
    available: !taken,
    slug,
    hostname: pinetHostname(slug),
    alternatives,
    reason: taken ? 'That subdomain is already reserved.' : undefined,
  };
}

async function freeAlternatives(slug: string): Promise<string[]> {
  const candidates = [`${slug}-2`, `${slug}-hub`, `${slug}-site`, `${slug}-app`]
    .map((s) => s.slice(0, 63).replace(/-+$/g, ''))
    .filter((s) => isValidSlug(s) && !isReservedSlug(s));
  if (candidates.length === 0) return [];
  const taken = await prisma.hostedSubdomain.findMany({
    where: { slug: { in: candidates } },
    select: { slug: true },
  });
  const takenSet = new Set(taken.map((t) => t.slug));
  return candidates.filter((c) => !takenSet.has(c));
}

/** Suggested slug for a project that does not have one yet. Not reserved. */
export async function suggestSlugForProject(projectId: string, userId: string): Promise<string | null> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, userId },
    select: { name: true, hostedSubdomain: { select: { slug: true } } },
  });
  if (!project || project.hostedSubdomain) return null;
  const base = slugFromName(project.name);
  if (isValidSlug(base) && !isReservedSlug(base) && !(await slugTaken(base))) return base;
  const alts = await freeAlternatives(base);
  return alts[0] ?? null;
}
