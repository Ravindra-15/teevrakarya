import { can, isTeamRole, type MeetingDto, type MeetingInput } from '@teevrakarya/shared';
import { isObjectIdOrHexString, type Types } from 'mongoose';
import { forbidden, notFound } from '../lib/errors';
import { Meeting, WorkRequest } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import { toMeetingDto } from '../request-serializers';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import type { RequestMeta } from './types';

/** Meetings group feedback ("19 Dec demo"). Everyone sees them; PM, tech lead and client owner manage them. */
export function createMeetingService({ realtime }: { realtime: Realtime }) {
  const publish = (access: ProjectAccess) =>
    realtime.toProject(access.project.id, 'all', 'meeting.changed', {
      projectId: access.project.id,
    });

  async function counts(access: ProjectAccess): Promise<Map<string, number>> {
    const rows = await WorkRequest.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          projectId: access.project._id,
          meetingId: { $ne: null },
          archivedAt: null,
          ...(isTeamRole(access.role) ? {} : { internal: false }),
        },
      },
      { $group: { _id: '$meetingId', count: { $sum: 1 } } },
    ]);
    return new Map(rows.map((row) => [row._id.toString(), row.count]));
  }

  return {
    async list(access: ProjectAccess): Promise<MeetingDto[]> {
      const [meetings, requestCounts] = await Promise.all([
        Meeting.find({ projectId: access.project._id })
          .sort({ date: -1, createdAt: -1 })
          .limit(200),
        counts(access),
      ]);
      return meetings.map((meeting) => toMeetingDto(meeting, requestCounts.get(meeting.id) ?? 0));
    },

    async create(
      access: ProjectAccess,
      user: UserDoc,
      input: MeetingInput,
      meta: RequestMeta,
    ): Promise<MeetingDto> {
      if (!can(access.role, 'meeting.manage')) throw forbidden('Your role can’t manage meetings.');
      const meeting = await Meeting.create({
        projectId: access.project._id,
        title: input.title,
        date: input.date,
        createdBy: user._id,
      });
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'meeting.created',
        targetType: 'meeting',
        targetId: meeting._id,
        targetLabel: meeting.title,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        after: { title: meeting.title, date: meeting.date },
        meta,
      });
      publish(access);
      return toMeetingDto(meeting, 0);
    },

    async update(
      access: ProjectAccess,
      user: UserDoc,
      meetingId: string,
      input: MeetingInput,
      meta: RequestMeta,
    ): Promise<MeetingDto> {
      if (!can(access.role, 'meeting.manage')) throw forbidden('Your role can’t manage meetings.');
      if (!isObjectIdOrHexString(meetingId)) throw notFound('Meeting not found.');
      const meeting = await Meeting.findOne({ _id: meetingId, projectId: access.project._id });
      if (!meeting) throw notFound('Meeting not found.');
      const before = { title: meeting.title, date: meeting.date };
      meeting.title = input.title;
      meeting.date = input.date;
      await meeting.save();
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'meeting.updated',
        targetType: 'meeting',
        targetId: meeting._id,
        targetLabel: meeting.title,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        before,
        after: { title: meeting.title, date: meeting.date },
        meta,
      });
      publish(access);
      return toMeetingDto(meeting, (await counts(access)).get(meeting.id) ?? 0);
    },
  };
}

export type MeetingService = ReturnType<typeof createMeetingService>;
