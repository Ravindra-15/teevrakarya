import { CLIENT_ROLES, can, type HistoryPage } from '@teevrakarya/shared';
import { forbidden } from '../lib/errors';
import { AuditEvent } from '../models/events.model';
import type { UserDoc } from '../models/user.model';
import { toHistoryEventDto } from '../request-serializers';
import type { ProjectAccess } from './access';
import { peopleById, viewerOf } from './requests';

/**
 * The project's change history, filtered by role exactly as the permission matrix says:
 * project managers see everything, tech leads code events and their own actions, developers
 * their own actions, client owners client actions (never internal or team-only events),
 * and client members nothing. Commercial values are removed for roles that may not see them.
 */
export function createHistoryService() {
  return {
    async page(
      access: ProjectAccess,
      user: UserDoc,
      query: { before?: string; limit: number },
    ): Promise<HistoryPage> {
      const projectId = access.project._id;
      let scope: HistoryPage['scope'];
      let filter: Record<string, unknown>;

      if (can(access.role, 'history.viewAll')) {
        scope = 'all';
        filter = { projectId };
      } else if (can(access.role, 'history.viewCodeEvents')) {
        scope = 'code_and_own';
        filter = {
          projectId,
          $or: [
            { action: { $regex: '^(repo|commit|code|github)\\.' } },
            { via: 'webhook' },
            { actorId: user._id },
          ],
        };
      } else if (can(access.role, 'history.viewOwnActions')) {
        scope = 'own';
        filter = { projectId, actorId: user._id };
      } else if (can(access.role, 'history.viewClientActions')) {
        scope = 'client';
        filter = { projectId, actorRole: { $in: [...CLIENT_ROLES] }, teamOnly: false };
      } else {
        throw forbidden('Your role can’t see the change history.');
      }
      if (query.before) filter.at = { $lt: new Date(query.before) };

      const events = await AuditEvent.find(filter)
        .sort({ at: -1 })
        .limit(query.limit + 1)
        .lean();
      const page = events.slice(0, query.limit);
      const people = await peopleById(
        page.flatMap((event) => (event.actorId ? [event.actorId] : [])),
      );
      const viewer = viewerOf(access, user.id);
      return {
        scope,
        events: page.map((event) => toHistoryEventDto(event, viewer, people)),
        nextBefore: events.length > query.limit ? (page.at(-1)?.at.toISOString() ?? null) : null,
      };
    },
  };
}

export type HistoryService = ReturnType<typeof createHistoryService>;
