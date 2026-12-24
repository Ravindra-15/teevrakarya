import {
  REPORT_TITLES,
  REQUEST_PRIORITIES,
  formatDateOnly,
  needsClientConfirmation,
  todayInTimeZone,
  type ReportKind,
} from '@teevrakarya/shared';
import { AuditEvent } from '../models/events.model';
import { CodeLink } from '../models/github.model';
import { WorkRequest, type RequestDoc } from '../models/request.model';
import { visibleRequestsFilter, type ViewerScope } from './context';

export interface ReportItem {
  key: string;
  title: string;
}

export interface ReportSection {
  title: string;
  items: ReportItem[];
}

export interface ReportFacts {
  header: string;
  sections: ReportSection[];
  notes: string[];
  /** Every key in the report: the AI may mention these and no others. */
  keys: Set<string>;
  empty: string;
}

const MAX_ITEMS = 8;
const WORKING = new Set(['approved', 'in_progress', 'in_review']);
const priorityRank = (request: RequestDoc) => REQUEST_PRIORITIES.indexOf(request.priority);

function byImportance(a: RequestDoc, b: RequestDoc): number {
  const priority = priorityRank(b) - priorityRank(a);
  if (priority !== 0) return priority;
  return (a.dueDate ?? '9999-12-31').localeCompare(b.dueDate ?? '9999-12-31');
}

/** Each request appears once, in the first (most important) section that wants it. */
function sectionsFrom(groups: { title: string; requests: RequestDoc[] }[]): ReportSection[] {
  const used = new Set<string>();
  const sections: ReportSection[] = [];
  for (const group of groups) {
    const items = group.requests
      .filter((request) => !used.has(request.id))
      .sort(byImportance)
      .slice(0, MAX_ITEMS);
    for (const request of items) used.add(request.id);
    if (items.length) {
      sections.push({
        title: group.title,
        items: items.map((request) => ({ key: request.key, title: request.title })),
      });
    }
  }
  return sections;
}

/**
 * What waits for this person, by role (also used by the progress portal). `open` holds the
 * requests this person may see that the client has not accepted yet.
 */
export function roleSections(
  open: RequestDoc[],
  scope: Pick<ViewerScope, 'userId' | 'role'>,
): { title: string; requests: RequestDoc[] }[] {
  const me = scope.userId;
  const awaitingClient = open.filter(
    (request) =>
      request.status === 'requested' && needsClientConfirmation(request) && !request.confirmedAt,
  );
  const mine: { title: string; requests: RequestDoc[] }[] = [];
  switch (scope.role) {
    case 'project_manager':
      mine.push({
        title: 'Waiting for your approval',
        requests: open.filter(
          (request) =>
            request.status === 'requested' &&
            (!needsClientConfirmation(request) || request.confirmedAt),
        ),
      });
      break;
    case 'client_owner':
      mine.push(
        { title: 'Waiting for your confirmation', requests: awaitingClient },
        {
          title: 'Ready for you to check',
          requests: open.filter((request) => request.status === 'done' && !request.internal),
        },
      );
      break;
    case 'developer':
      mine.push({
        title: 'Your work',
        requests: open.filter(
          (request) =>
            WORKING.has(request.status) && request.assigneeIds.some((id) => id.toString() === me),
        ),
      });
      break;
    case 'tech_lead':
      mine.push({
        title: 'In review',
        requests: open.filter((request) => request.status === 'in_review'),
      });
      break;
    case 'client_member':
      mine.push({
        title: 'Your requests in progress',
        requests: open.filter(
          (request) => request.createdBy.toString() === me && request.status !== 'done',
        ),
      });
      break;
  }
  return mine;
}

async function priorities(
  projectId: RequestDoc['projectId'],
  scope: ViewerScope,
  today: string,
): Promise<{ sections: ReportSection[]; notes: string[] }> {
  const open = await WorkRequest.find({
    ...visibleRequestsFilter(projectId, scope),
    status: { $ne: 'client_accepted' },
  }).limit(1_000);
  const notDone = open.filter((request) => request.status !== 'done');
  const awaitingClient = open.filter(
    (request) =>
      request.status === 'requested' && needsClientConfirmation(request) && !request.confirmedAt,
  );
  const mine = roleSections(open, scope);
  const sections = sectionsFrom([
    ...mine,
    {
      title: 'Overdue',
      requests: notDone.filter((request) => request.dueDate !== null && request.dueDate < today),
    },
    { title: 'Due today', requests: notDone.filter((request) => request.dueDate === today) },
    {
      title: 'Urgent and high priority',
      requests: notDone.filter(
        (request) =>
          WORKING.has(request.status) &&
          (request.priority === 'urgent' || request.priority === 'high'),
      ),
    },
  ]);
  const notes: string[] = [];
  if (scope.role === 'project_manager' && awaitingClient.length) {
    notes.push(
      `${awaitingClient.length} ${awaitingClient.length === 1 ? 'request is' : 'requests are'} waiting for the client owner to confirm.`,
    );
  }
  return { sections, notes };
}

async function progress(
  projectId: RequestDoc['projectId'],
  scope: ViewerScope,
  today: string,
  timeZone: string,
  now: Date,
): Promise<{ sections: ReportSection[]; notes: string[] }> {
  const since = new Date(now.getTime() - 48 * 60 * 60 * 1000);
  const isToday = (date: Date | null | undefined) =>
    date ? todayInTimeZone(timeZone, date) === today : false;
  const recent = await WorkRequest.find({
    ...visibleRequestsFilter(projectId, scope),
    updatedAt: { $gte: since },
  }).limit(1_000);
  const moves = await AuditEvent.find({
    projectId,
    action: { $in: ['request.moved', 'request.reopened'] },
    at: { $gte: since },
  })
    .select('action targetId after at')
    .lean();
  const todayMoves = moves.filter((move) => isToday(move.at));
  const movedTo = (status: string) =>
    new Set(
      todayMoves
        .filter((move) => move.action === 'request.moved' && move.after?.status === status)
        .map((move) => move.targetId),
    );
  const reviewed = movedTo('in_review');
  const reopened = new Set(
    todayMoves.filter((move) => move.action === 'request.reopened').map((move) => move.targetId),
  );
  const sections = sectionsFrom([
    {
      title: 'Accepted by the client',
      requests: recent.filter((request) => isToday(request.acceptedAt)),
    },
    { title: 'Done today', requests: recent.filter((request) => isToday(request.doneAt)) },
    { title: 'Reopened', requests: recent.filter((request) => reopened.has(request.id)) },
    { title: 'Moved to review', requests: recent.filter((request) => reviewed.has(request.id)) },
    { title: 'Approved today', requests: recent.filter((request) => isToday(request.approvedAt)) },
    { title: 'New requests', requests: recent.filter((request) => isToday(request.createdAt)) },
  ]);
  const notes: string[] = [];
  if (scope.seesCode) {
    const links = await CodeLink.find({
      projectId,
      kind: 'commit',
      state: 'linked',
      createdAt: { $gte: since },
    })
      .select('repositoryId createdAt')
      .lean();
    const count = links.filter(
      (link) =>
        isToday(link.createdAt) &&
        (!scope.repoScope || scope.repoScope.has(link.repositoryId.toString())),
    ).length;
    if (count)
      notes.push(
        `${count} ${count === 1 ? 'commit was' : 'commits were'} linked to requests today.`,
      );
  }
  return { sections, notes };
}

/** The facts behind a daily report, from what this person may see, in their own timezone. */
export async function buildReportFacts(input: {
  project: { _id: RequestDoc['projectId']; name: string };
  scope: ViewerScope;
  kind: ReportKind;
  timeZone: string;
  now?: Date;
}): Promise<ReportFacts> {
  const now = input.now ?? new Date();
  const today = todayInTimeZone(input.timeZone, now);
  const { sections, notes } =
    input.kind === 'priorities'
      ? await priorities(input.project._id, input.scope, today)
      : await progress(input.project._id, input.scope, today, input.timeZone, now);
  return {
    header: `*${input.project.name} · ${REPORT_TITLES[input.kind]} (${formatDateOnly(today)})*`,
    sections,
    notes,
    keys: new Set(sections.flatMap((section) => section.items.map((item) => item.key))),
    empty:
      input.kind === 'priorities'
        ? 'Nothing urgent right now. Everything is on track.'
        : 'Nothing has moved yet today.',
  };
}

/** WhatsApp-ready text: *bold* headings and • bullets. */
export function reportText(facts: ReportFacts): string {
  const blocks = facts.sections.map(
    (section) =>
      `*${section.title}*\n${section.items.map((item) => `• ${item.key} ${item.title}`).join('\n')}`,
  );
  const body = blocks.length ? blocks.join('\n\n') : facts.empty;
  return [facts.header, body, ...(facts.notes.length ? [facts.notes.join('\n')] : [])].join('\n\n');
}
