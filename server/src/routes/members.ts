/**
 * Team collaborator routes, nested under /api/projects/:id/members
 * and invite accept at /api/invites/:token/accept.
 */
import { Router, Response } from 'express';
import { z } from 'zod';
import { piAuthMiddleware, AuthenticatedRequest } from '../middleware/piAuth';
import { requireProjectRole, type ProjectAuthorizedRequest } from '../middleware/requireProjectRole';
import {
  acceptInvite,
  changeMemberRole,
  inviteMember,
  listPendingInvitesForUser,
  listProjectMembers,
  revokeMember,
  TeamError,
} from '../services/teamService';
import { getRouteParam } from '../utils/routeParams';
import { logger } from '../utils/logger';

export const membersRouter = Router({ mergeParams: true });
membersRouter.use(piAuthMiddleware);

membersRouter.get(
  '/',
  requireProjectRole('VIEWER'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      const data = await listProjectMembers(getRouteParam(req.params.id), {
        includeInviteTokens: req.projectAccess?.role === 'ADMIN',
      });
      res.json(data);
    } catch (err) {
      if (err instanceof TeamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to list members', { error: err });
      res.status(500).json({ error: 'Failed to list members' });
    }
  },
);

const inviteSchema = z.object({
  piUsername: z.string().min(1).max(80),
  role: z.enum(['VIEWER', 'DEPLOYER', 'ADMIN']),
});

membersRouter.post(
  '/invite',
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const parsed = inviteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a Pi username and a role.' });
      return;
    }
    try {
      const result = await inviteMember({
        projectId: getRouteParam(req.params.id),
        invitedByUserId: req.user!.id,
        piUsername: parsed.data.piUsername,
        role: parsed.data.role,
      });
      res.status(201).json({
        member: result.member,
        invite: {
          id: result.invite.id,
          token: result.invite.token,
          piUsername: result.invite.piUsername,
          role: result.invite.role,
          status: result.invite.status,
          expiresAt: result.invite.expiresAt,
        },
      });
    } catch (err) {
      if (err instanceof TeamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to invite member', { error: err });
      res.status(500).json({ error: 'Failed to send invite' });
    }
  },
);

const roleSchema = z.object({
  role: z.enum(['VIEWER', 'DEPLOYER', 'ADMIN']),
});

membersRouter.patch(
  '/:memberId',
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    const parsed = roleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Role must be Viewer, Deployer, or Admin.' });
      return;
    }
    try {
      const member = await changeMemberRole({
        projectId: getRouteParam(req.params.id),
        memberId: getRouteParam(req.params.memberId),
        role: parsed.data.role,
      });
      res.json({ member });
    } catch (err) {
      if (err instanceof TeamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to change member role', { error: err });
      res.status(500).json({ error: 'Failed to change role' });
    }
  },
);

membersRouter.delete(
  '/:memberId',
  requireProjectRole('ADMIN'),
  async (req: ProjectAuthorizedRequest, res: Response): Promise<void> => {
    try {
      await revokeMember({
        projectId: getRouteParam(req.params.id),
        memberId: getRouteParam(req.params.memberId),
      });
      res.status(204).send();
    } catch (err) {
      if (err instanceof TeamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to revoke member', { error: err });
      res.status(500).json({ error: 'Failed to revoke access' });
    }
  },
);

export const invitesRouter = Router();
invitesRouter.use(piAuthMiddleware);

invitesRouter.get('/pending', async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const invites = await listPendingInvitesForUser(req.user!.username);
    res.json({
      invites: invites.map((inv) => ({
        id: inv.id,
        token: inv.token,
        role: inv.role,
        projectId: inv.project.id,
        projectName: inv.project.name,
        expiresAt: inv.expiresAt,
        createdAt: inv.createdAt,
      })),
    });
  } catch (err) {
    logger.error('Failed to list pending invites', { error: err });
    res.status(500).json({ error: 'Failed to list invites' });
  }
});

invitesRouter.post(
  '/:token/accept',
  async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    try {
      const result = await acceptInvite({
        token: getRouteParam(req.params.token),
        userId: req.user!.id,
        username: req.user!.username,
      });
      res.json({ member: result.member, projectId: result.projectId });
    } catch (err) {
      if (err instanceof TeamError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      logger.error('Failed to accept invite', { error: err });
      res.status(500).json({ error: 'Failed to accept invite' });
    }
  },
);
