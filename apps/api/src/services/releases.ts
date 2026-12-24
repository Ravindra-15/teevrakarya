import {
  MAX_RELEASE_ITEMS,
  PROJECT_ROLES,
  REQUEST_TYPES,
  can,
  defaultReleaseTitle,
  todayInTimeZone,
  type CreateReleaseNoteInput,
  type ReleaseNoteDto,
  type UpdateReleaseNoteInput,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import { badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { ReleaseNote, type ReleaseNoteDoc } from '../models/portal.model';
import { WorkRequest } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import type { JobQueue } from '../queue/types';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import { projectRoleHolders, type NotificationService } from './notifications';
import { peopleById } from './requests';
import type { RequestMeta } from './types';

const DAY = 86_400_000;

const versionConflict = (currentVersion: number) =>
  conflict('VERSION_CONFLICT', 'Someone else changed these release notes. Refresh to see them.', {
    details: { currentVersion },
  });

export async function toReleaseNoteDto(
  note: ReleaseNoteDoc,
  access: Pick<ProjectAccess, 'role'>,
): Promise<ReleaseNoteDto> {
  const people = await peopleById([note.createdBy]);
  return {
    id: note.id,
    title: note.title,
    intro: note.intro,
    from: note.from,
    to: note.to,
    status: note.status,
    items: note.items.map((item) => ({ key: item.key, type: item.type, line: item.line })),
    source: note.source,
    polishing: note.polishing,
    polishError: note.polishError,
    createdBy: people.get(note.createdBy.toString()) ?? null,
    publishedAt: note.publishedAt?.toISOString() ?? null,
    version: note.version,
    updatedAt: note.updatedAt.toISOString(),
    canEdit: note.status === 'draft' && can(access.role, 'release.manage'),
  };
}

/**
 * Client-friendly release notes. A project manager builds a draft from the requests finished in a
 * period (never internal tasks, code or money), edits or polishes it, then publishes it to everyone
 * in the project. Published notes cannot change, so clients can trust what they were told.
 */
export function createReleaseService(deps: {
  queue: JobQueue;
  realtime: Realtime;
  notifications: NotificationService;
}) {
  const { realtime, queue, notifications } = deps;

  function publishChange(access: ProjectAccess, audience: 'team' | 'all') {
    realtime.toProject(access.project.id, audience, 'release.changed', {
      projectId: access.project.id,
    });
  }

  function assertManager(access: ProjectAccess) {
    if (!can(access.role, 'release.manage')) {
      throw forbidden('Only project managers write release notes.');
    }
  }

  /** Drafts are for managers only: anyone else gets 404, as if they did not exist. */
  async function findNote(access: ProjectAccess, id: string): Promise<ReleaseNoteDoc> {
    if (!isObjectIdOrHexString(id)) throw notFound('Release notes not found.');
    const note = await ReleaseNote.findOne({ _id: id, projectId: access.project._id });
    if (!note || (note.status === 'draft' && !can(access.role, 'release.manage'))) {
      throw notFound('Release notes not found.');
    }
    return note;
  }

  async function findDraft(access: ProjectAccess, id: string, version: number) {
    assertManager(access);
    const note = await findNote(access, id);
    if (note.status !== 'draft') {
      throw conflict('CONFLICT', 'Published release notes can’t be changed.');
    }
    if (note.version !== version) throw versionConflict(note.version);
    return note;
  }

  function audit(
    access: ProjectAccess,
    user: UserDoc,
    note: ReleaseNoteDoc,
    action: string,
    meta: RequestMeta,
    after: Record<string, unknown> = {},
  ) {
    return recordAudit({
      actorId: user._id,
      actorRole: access.role,
      action,
      targetType: 'release_note',
      targetId: note._id,
      targetLabel: note.title,
      projectId: access.project._id,
      workspaceId: access.project.workspaceId,
      // Drafts concern the project manager only; publishing is visible to the client owner too.
      teamOnly: action !== 'release.published',
      after,
      meta,
    });
  }

  return {
    async list(access: ProjectAccess): Promise<ReleaseNoteDto[]> {
      const notes = await ReleaseNote.find({
        projectId: access.project._id,
        ...(can(access.role, 'release.manage') ? {} : { status: 'published' }),
      })
        .sort({ status: 1, publishedAt: -1, updatedAt: -1 })
        .limit(50);
      return Promise.all(notes.map((note) => toReleaseNoteDto(note, access)));
    },

    async get(access: ProjectAccess, id: string): Promise<ReleaseNoteDto> {
      return toReleaseNoteDto(await findNote(access, id), access);
    },

    /** Builds a draft from requests finished (done or accepted) in the period, in your timezone. */
    async create(
      access: ProjectAccess,
      user: UserDoc,
      input: CreateReleaseNoteInput,
      meta: RequestMeta,
    ): Promise<ReleaseNoteDto> {
      assertManager(access);
      const from = new Date(Date.parse(`${input.from}T00:00:00Z`) - DAY);
      const to = new Date(Date.parse(`${input.to}T00:00:00Z`) + 2 * DAY);
      const candidates = await WorkRequest.find({
        projectId: access.project._id,
        archivedAt: null,
        internal: false,
        status: { $in: ['done', 'client_accepted'] },
        $or: [{ doneAt: { $gte: from, $lt: to } }, { acceptedAt: { $gte: from, $lt: to } }],
      }).sort({ number: 1 });
      const inPeriod = (date: Date | null) => {
        if (!date) return false;
        const day = todayInTimeZone(user.timezone, date);
        return day >= input.from && day <= input.to;
      };
      const finished = candidates
        .filter((request) => inPeriod(request.acceptedAt) || inPeriod(request.doneAt))
        .sort(
          (a, b) =>
            REQUEST_TYPES.indexOf(a.type) - REQUEST_TYPES.indexOf(b.type) || a.number - b.number,
        )
        .slice(0, MAX_RELEASE_ITEMS);
      if (finished.length === 0) {
        const message = 'Nothing was finished in these dates. Try a longer period.';
        throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { to: message } });
      }
      const note = await ReleaseNote.create({
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        title: defaultReleaseTitle(input.from, input.to),
        intro: '',
        from: input.from,
        to: input.to,
        items: finished.map((request) => ({
          requestId: request._id,
          key: request.key,
          type: request.type,
          line: request.title.slice(0, 200),
        })),
        createdBy: user._id,
      });
      await audit(access, user, note, 'release.drafted', meta, { items: note.items.length });
      publishChange(access, 'team');
      return toReleaseNoteDto(note, access);
    },

    /** Edits a draft: title, intro, and the lines to keep (removed or reworded, never added). */
    async update(
      access: ProjectAccess,
      user: UserDoc,
      id: string,
      input: UpdateReleaseNoteInput,
      meta: RequestMeta,
    ): Promise<ReleaseNoteDto> {
      const note = await findDraft(access, id, input.version);
      if (input.items) {
        const existing = new Map(note.items.map((item) => [item.key, item]));
        const seen = new Set<string>();
        const items = input.items.map((item) => {
          const current = existing.get(item.key);
          if (!current || seen.has(item.key)) {
            throw badRequest('VALIDATION_ERROR', 'Only requests already in the draft can be kept.');
          }
          seen.add(item.key);
          return {
            requestId: current.requestId,
            key: current.key,
            type: current.type,
            line: item.line,
          };
        });
        if (items.length === 0) {
          throw badRequest('VALIDATION_ERROR', 'Keep at least one change, or delete the draft.');
        }
        note.items = items;
      }
      if (input.title !== undefined) note.title = input.title;
      if (input.intro !== undefined) note.intro = input.intro;
      note.version += 1;
      const saved = await ReleaseNote.findOneAndUpdate(
        { _id: note._id, version: input.version, status: 'draft' },
        {
          $set: {
            title: note.title,
            intro: note.intro,
            items: note.items,
            version: note.version,
            polishError: null,
          },
        },
        { returnDocument: 'after' },
      );
      if (!saved) throw versionConflict(input.version + 1);
      await audit(access, user, saved, 'release.edited', meta);
      publishChange(access, 'team');
      return toReleaseNoteDto(saved, access);
    },

    /** Asks the worker to polish the wording with AI. The facts (which requests) never change. */
    async polish(
      access: ProjectAccess,
      user: UserDoc,
      id: string,
      version: number,
      meta: RequestMeta,
    ): Promise<ReleaseNoteDto> {
      // The worker owns the AI settings: without a provider it says so on the draft.
      const note = await findDraft(access, id, version);
      if (note.polishing) return toReleaseNoteDto(note, access);
      const saved = await ReleaseNote.findOneAndUpdate(
        { _id: note._id, version, status: 'draft', polishing: false },
        { $set: { polishing: true, polishError: null } },
        { returnDocument: 'after' },
      );
      if (!saved) throw versionConflict(version);
      await queue.enqueue('ai.release_notes', { releaseNoteId: saved.id });
      await audit(access, user, saved, 'release.polish_requested', meta);
      publishChange(access, 'team');
      return toReleaseNoteDto(saved, access);
    },

    /** Publishes a draft to everyone in the project and lets them know. */
    async publish(
      access: ProjectAccess,
      user: UserDoc,
      id: string,
      version: number,
      meta: RequestMeta,
    ): Promise<ReleaseNoteDto> {
      const note = await findDraft(access, id, version);
      if (note.polishing) {
        throw conflict('CONFLICT', 'Wait for the AI to finish polishing, then publish.');
      }
      // Internal tasks never appear; drop anything that became hidden or was archived meanwhile.
      const stillVisible = new Set(
        (
          await WorkRequest.find({
            _id: { $in: note.items.map((item) => item.requestId) },
            internal: false,
            archivedAt: null,
          }).select('_id')
        ).map((request) => request.id),
      );
      const items = note.items.filter((item) => stillVisible.has(item.requestId.toString()));
      if (items.length === 0) {
        throw badRequest('VALIDATION_ERROR', 'None of these requests can be shown any more.');
      }
      const saved = await ReleaseNote.findOneAndUpdate(
        { _id: note._id, version, status: 'draft' },
        {
          $set: {
            status: 'published',
            items,
            publishedAt: new Date(),
            publishedBy: user._id,
            version: version + 1,
          },
        },
        { returnDocument: 'after' },
      );
      if (!saved) throw versionConflict(version + 1);
      await audit(access, user, saved, 'release.published', meta, { items: items.length });
      publishChange(access, 'all');
      await notifications.projectNotice({
        access,
        actor: user,
        userIds: await projectRoleHolders(access.project, [...PROJECT_ROLES]),
        type: 'release.published',
        title: `New in ${access.project.name}: ${saved.title}`,
        body: `${items.length} ${items.length === 1 ? 'change' : 'changes'}${saved.intro ? ` · ${saved.intro}` : ''}`,
        url: `/app/projects/${access.project.id}/releases?note=${saved.id}`,
      });
      return toReleaseNoteDto(saved, access);
    },

    async remove(
      access: ProjectAccess,
      user: UserDoc,
      id: string,
      meta: RequestMeta,
    ): Promise<void> {
      assertManager(access);
      const note = await findNote(access, id);
      if (note.status !== 'draft') {
        throw conflict('CONFLICT', 'Published release notes can’t be deleted.');
      }
      await ReleaseNote.deleteOne({ _id: note._id, status: 'draft' });
      await audit(access, user, note, 'release.deleted', meta);
      publishChange(access, 'team');
    },
  };
}

export type ReleaseService = ReturnType<typeof createReleaseService>;
