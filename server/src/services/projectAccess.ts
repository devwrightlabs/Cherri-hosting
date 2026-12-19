/**
 * Project access resolution for owner + collaborator RBAC.
 *
 * The project owner is always ADMIN. Collaborators gain access only while
 * their ProjectMember row is ACTIVE. PENDING / REVOKED members are treated
 * as having no access (404, same as a stranger — we never leak existence
 * beyond "not found").
 */
import { prisma } from '../utils/prismaClient';

export type ProjectRole = 'VIEWER' | 'DEPLOYER' | 'ADMIN';

const ROLE_RANK: Record<ProjectRole, number> = {
  VIEWER: 1,
  DEPLOYER: 2,
  ADMIN: 3,
};

export function isProjectRole(value: string): value is ProjectRole {
  return value === 'VIEWER' || value === 'DEPLOYER' || value === 'ADMIN';
}

export function roleAtLeast(actual: ProjectRole, required: ProjectRole): boolean {
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export interface ProjectAccess {
  projectId: string;
  ownerId: string;
  role: ProjectRole;
  isOwner: boolean;
}

/**
 * Resolve the caller's role on a project. Returns null when the project does
 * not exist, is deleted, or the caller is neither owner nor an ACTIVE member.
 */
export async function resolveProjectAccess(
  projectId: string,
  userId: string,
): Promise<ProjectAccess | null> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, lifecycleStatus: { not: 'DELETED' } },
    select: { id: true, userId: true },
  });
  if (!project) return null;

  if (project.userId === userId) {
    return { projectId: project.id, ownerId: project.userId, role: 'ADMIN', isOwner: true };
  }

  const member = await prisma.projectMember.findFirst({
    where: {
      projectId,
      status: 'ACTIVE',
      OR: [{ userId }, { user: { id: userId } }],
    },
    select: { role: true },
  });
  if (!member || !isProjectRole(member.role)) return null;

  return {
    projectId: project.id,
    ownerId: project.userId,
    role: member.role,
    isOwner: false,
  };
}

/** Prisma `where` matching projects the user owns or actively collaborates on. */
export function accessibleProjectsWhere(userId: string) {
  return {
    lifecycleStatus: { not: 'DELETED' as const },
    OR: [
      { userId },
      { members: { some: { userId, status: 'ACTIVE' } } },
    ],
  };
}

export async function listAccessibleProjectIds(userId: string): Promise<string[]> {
  const rows = await prisma.project.findMany({
    where: accessibleProjectsWhere(userId),
    select: { id: true },
  });
  return rows.map((r) => r.id);
}
