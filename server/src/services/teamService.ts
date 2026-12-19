/**
 * Team collaborator invites and role changes.
 *
 * Invites are addressed by Pi username. Access is granted only after the
 * named user accepts. Revoking a member immediately drops ACTIVE access.
 * Usernames are matched case-insensitively and stored lowercase.
 */
import crypto from 'crypto';
import { prisma } from '../utils/prismaClient';
import { isProjectRole, type ProjectRole } from './projectAccess';

const INVITE_TTL_MS = 14 * 24 * 3600_000;

export class TeamError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'TeamError';
    this.status = status;
  }
}

export function normalizeUsername(username: string): string {
  return username.trim().replace(/^@/, '').toLowerCase();
}

async function findMemberByUsername(projectId: string, username: string) {
  return prisma.projectMember.findFirst({
    where: {
      projectId,
      piUsername: { equals: username, mode: 'insensitive' },
    },
  });
}

export async function listProjectMembers(
  projectId: string,
  opts: { includeInviteTokens?: boolean } = {},
) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      userId: true,
      user: { select: { id: true, username: true, piUserId: true } },
    },
  });
  if (!project) throw new TeamError(404, 'Project not found');

  const members = await prisma.projectMember.findMany({
    where: { projectId, status: { in: ['PENDING', 'ACTIVE'] } },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      userId: true,
      piUsername: true,
      role: true,
      status: true,
      invitedBy: true,
      createdAt: true,
    },
  });

  const invites = await prisma.projectInvite.findMany({
    where: { projectId, status: 'PENDING', expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      token: true,
      piUsername: true,
      role: true,
      status: true,
      expiresAt: true,
      createdAt: true,
      memberId: true,
    },
  });

  const includeTokens = opts.includeInviteTokens === true;

  return {
    owner: {
      id: `owner:${project.user.id}`,
      userId: project.user.id,
      piUsername: project.user.username,
      role: 'ADMIN' as const,
      status: 'ACTIVE' as const,
      isOwner: true,
    },
    members: members.map((m) => ({ ...m, isOwner: false })),
    invites: invites.map((invite) => {
      if (includeTokens) return invite;
      const { token: _token, ...rest } = invite;
      return rest;
    }),
  };
}

export async function inviteMember(opts: {
  projectId: string;
  invitedByUserId: string;
  piUsername: string;
  role: string;
}) {
  if (!isProjectRole(opts.role)) {
    throw new TeamError(400, 'Role must be Viewer, Deployer, or Admin.');
  }
  const username = normalizeUsername(opts.piUsername);
  if (!username) throw new TeamError(400, 'Enter a Pi username to invite.');

  const project = await prisma.project.findUnique({
    where: { id: opts.projectId },
    select: { id: true, userId: true, user: { select: { username: true } } },
  });
  if (!project) throw new TeamError(404, 'Project not found');

  if (normalizeUsername(project.user.username) === username) {
    throw new TeamError(400, 'The project owner already has full access.');
  }

  const existing = await findMemberByUsername(opts.projectId, username);
  if (existing && existing.status === 'ACTIVE') {
    throw new TeamError(409, 'That person is already on this project.');
  }
  if (existing && existing.status === 'PENDING') {
    throw new TeamError(409, 'An invite is already pending for that username.');
  }

  const invitee = await prisma.user.findFirst({
    where: { username: { equals: username, mode: 'insensitive' } },
    select: { id: true, username: true },
  });

  const storedUsername = invitee ? normalizeUsername(invitee.username) : username;
  const token = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const role = opts.role as ProjectRole;

  let member;
  try {
    member = existing
      ? await prisma.projectMember.update({
          where: { id: existing.id },
          data: {
            status: 'PENDING',
            role,
            userId: invitee?.id ?? null,
            invitedBy: opts.invitedByUserId,
            piUsername: storedUsername,
          },
        })
      : await prisma.projectMember.create({
          data: {
            projectId: opts.projectId,
            userId: invitee?.id ?? null,
            piUsername: storedUsername,
            role,
            status: 'PENDING',
            invitedBy: opts.invitedByUserId,
          },
        });
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
    if (code === 'P2002') {
      throw new TeamError(409, 'An invite is already pending for that username.');
    }
    throw err;
  }

  await prisma.projectInvite.updateMany({
    where: {
      projectId: opts.projectId,
      piUsername: { equals: storedUsername, mode: 'insensitive' },
      status: 'PENDING',
    },
    data: { status: 'REVOKED' },
  });

  const invite = await prisma.projectInvite.create({
    data: {
      projectId: opts.projectId,
      token,
      piUsername: storedUsername,
      role,
      invitedBy: opts.invitedByUserId,
      status: 'PENDING',
      expiresAt,
      memberId: member.id,
    },
  });

  if (invitee) {
    await prisma.notification.create({
      data: {
        userId: invitee.id,
        type: 'PROJECT_INVITE',
        message: `You were invited to collaborate on a project as ${role.toLowerCase()}.`,
      },
    }).catch(() => undefined);
  }

  return { member, invite };
}

export async function changeMemberRole(opts: {
  projectId: string;
  memberId: string;
  role: string;
}) {
  if (!isProjectRole(opts.role)) {
    throw new TeamError(400, 'Role must be Viewer, Deployer, or Admin.');
  }
  if (opts.memberId.startsWith('owner:')) {
    throw new TeamError(400, 'The project owner role cannot be changed.');
  }
  const member = await prisma.projectMember.findFirst({
    where: { id: opts.memberId, projectId: opts.projectId },
  });
  if (!member || member.status === 'REVOKED') {
    throw new TeamError(404, 'Member not found');
  }
  const updated = await prisma.projectMember.update({
    where: { id: member.id },
    data: { role: opts.role },
  });
  return updated;
}

export async function revokeMember(opts: { projectId: string; memberId: string }) {
  if (opts.memberId.startsWith('owner:')) {
    throw new TeamError(400, 'The project owner cannot be removed.');
  }
  const member = await prisma.projectMember.findFirst({
    where: { id: opts.memberId, projectId: opts.projectId },
  });
  if (!member) throw new TeamError(404, 'Member not found');

  await prisma.projectMember.update({
    where: { id: member.id },
    data: { status: 'REVOKED' },
  });
  await prisma.projectInvite.updateMany({
    where: { projectId: opts.projectId, memberId: member.id, status: 'PENDING' },
    data: { status: 'REVOKED' },
  });
  return { ok: true };
}

export async function acceptInvite(opts: {
  token: string;
  userId: string;
  username: string;
}) {
  const invite = await prisma.projectInvite.findUnique({
    where: { token: opts.token },
  });
  if (!invite || invite.status !== 'PENDING') {
    throw new TeamError(404, 'Invite not found or already used.');
  }
  if (invite.expiresAt.getTime() < Date.now()) {
    await prisma.projectInvite.update({
      where: { id: invite.id },
      data: { status: 'EXPIRED' },
    });
    throw new TeamError(410, 'This invite has expired.');
  }
  if (normalizeUsername(invite.piUsername) !== normalizeUsername(opts.username)) {
    throw new TeamError(403, 'This invite was sent to a different Pi username.');
  }

  const memberId = invite.memberId;
  if (!memberId) throw new TeamError(404, 'Invite not found or already used.');

  const member = await prisma.projectMember.update({
    where: { id: memberId },
    data: {
      status: 'ACTIVE',
      userId: opts.userId,
      piUsername: normalizeUsername(opts.username),
      role: invite.role,
    },
  });
  await prisma.projectInvite.update({
    where: { id: invite.id },
    data: { status: 'ACCEPTED', acceptedAt: new Date() },
  });
  return { member, projectId: invite.projectId };
}

export async function listPendingInvitesForUser(username: string) {
  return prisma.projectInvite.findMany({
    where: {
      status: 'PENDING',
      expiresAt: { gt: new Date() },
      piUsername: { equals: username, mode: 'insensitive' },
    },
    include: { project: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  });
}
