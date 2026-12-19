/**
 * Server-side RBAC gate for project-scoped routes.
 *
 * Usage:
 *   router.get('/:id/analytics', piAuthMiddleware, requireProjectRole('VIEWER'), handler)
 *
 * Resolves `:id` or `:projectId`. Missing access is 404 (no existence leak).
 * Insufficient role is 403 with a plain-language error.
 */
import { Response, NextFunction } from 'express';
import { AuthenticatedRequest } from './piAuth';
import { getRouteParam } from '../utils/routeParams';
import {
  resolveProjectAccess,
  roleAtLeast,
  type ProjectAccess,
  type ProjectRole,
} from '../services/projectAccess';

export interface ProjectAuthorizedRequest extends AuthenticatedRequest {
  projectAccess?: ProjectAccess;
}

function projectIdFromReq(req: ProjectAuthorizedRequest): string | null {
  const raw = req.params.id ?? req.params.projectId;
  if (!raw) return null;
  try {
    return getRouteParam(raw);
  } catch {
    return null;
  }
}

export function requireProjectRole(minRole: ProjectRole) {
  return async (
    req: ProjectAuthorizedRequest,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    if (!req.user?.id) {
      res.status(401).json({ error: 'Not authenticated' });
      return;
    }
    const projectId = projectIdFromReq(req);
    if (!projectId) {
      res.status(400).json({ error: 'Project id is required' });
      return;
    }
    try {
      const access = await resolveProjectAccess(projectId, req.user.id);
      if (!access) {
        res.status(404).json({ error: 'Project not found' });
        return;
      }
      if (!roleAtLeast(access.role, minRole)) {
        res.status(403).json({
          error: 'You do not have permission to do that on this project.',
          requiredRole: minRole,
          role: access.role,
        });
        return;
      }
      req.projectAccess = access;
      next();
    } catch {
      res.status(500).json({ error: 'Failed to check project access' });
    }
  };
}

/**
 * Inline helper for handlers that already loaded auth and need a specific
 * role. Writes the error response and returns null when access is denied.
 */
export async function assertProjectRole(
  req: AuthenticatedRequest,
  res: Response,
  projectId: string,
  minRole: ProjectRole,
): Promise<ProjectAccess | null> {
  if (!req.user?.id) {
    res.status(401).json({ error: 'Not authenticated' });
    return null;
  }
  const access = await resolveProjectAccess(projectId, req.user.id);
  if (!access) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  if (!roleAtLeast(access.role, minRole)) {
    res.status(403).json({
      error: 'You do not have permission to do that on this project.',
      requiredRole: minRole,
      role: access.role,
    });
    return null;
  }
  return access;
}
