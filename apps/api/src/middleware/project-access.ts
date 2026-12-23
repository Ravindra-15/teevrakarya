import { can, type ProjectPermission } from '@teevrakarya/shared';
import type { NextFunction, Request, Response } from 'express';
import { forbidden, notFound } from '../lib/errors';
import { getAuth, param } from '../lib/http';
import { getProjectAccess, type ProjectAccess } from '../services/access';

/**
 * Loads the project from :projectId with the caller's role. People outside the project get 404,
 * so they cannot even learn that it exists.
 */
export async function loadProjectAccess(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  req.project = await getProjectAccess(getAuth(req).userId, param(req, 'projectId'));
  next();
}

export function getProjectContext(req: Request): ProjectAccess {
  if (!req.project) throw notFound('Project not found.');
  return req.project;
}

/**
 * Route guard from the shared permission map: passes if the caller's role has any of the
 * listed permissions. Card-level rules (for example "only your assigned work") are checked
 * again in the service, where the card is known.
 */
export function requirePermission(...permissions: ProjectPermission[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const access = getProjectContext(req);
    if (!permissions.some((permission) => can(access.role, permission))) {
      throw forbidden("Your role in this project can't do that.");
    }
    next();
  };
}
