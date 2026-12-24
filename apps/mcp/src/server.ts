import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  PROJECT_ROLE_LABELS,
  REPO_PROGRESS_LABELS,
  REPORT_KINDS,
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  REQUEST_TYPE_LABELS,
  formatDateOnly,
  isTeamRole,
  type AssistantAnswerDto,
  type CommentDto,
  type FeedbackDto,
  type ProjectDto,
  type ProjectProgressDto,
  type RepositoryDto,
  type RequestCodeDto,
  type RequestDto,
  type UserDto,
} from '@teevrakarya/shared';
import { z } from 'zod';
import { ApiError, type ApiClient } from './api';

export const SERVER_NAME = 'teevrakarya';
export const SERVER_VERSION = '0.1.0';

export interface ServerOptions {
  /** The web app's address, for links back to requests. */
  webUrl: string;
  /** How often to check on background work (feedback, reports). */
  pollMs?: number;
  /** How long to wait for background work before handing back a link. */
  waitMs?: number;
}

const projectIdSchema = z
  .string()
  .regex(/^[a-f\d]{24}$/i, 'Use a project id from list_projects')
  .optional()
  .describe('The project id (from list_projects). Leave it out if you are in one project only.');
const keySchema = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/, 'Use a request key such as TK-12')
  .describe('The request key, for example TK-12.');

const text = (value: string): CallToolResult => ({ content: [{ type: 'text', text: value }] });
const failure = (message: string): CallToolResult => ({
  content: [{ type: 'text', text: message }],
  isError: true,
});

/** API errors become readable tool errors; anything else is a short generic one. */
async function run(work: () => Promise<string>): Promise<CallToolResult> {
  try {
    return text(await work());
  } catch (error) {
    if (error instanceof ApiError) {
      const hint =
        error.status === 403
          ? ' (your role in this project, or this token’s scope, does not allow it)'
          : error.status === 401
            ? ' (create a new personal access token in Teevrakarya’s account settings)'
            : '';
      return failure(`${error.message}${hint}`);
    }
    return failure(error instanceof Error ? error.message : 'Something went wrong.');
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function requestLine(request: RequestDto): string {
  const parts = [
    request.key,
    REQUEST_STATUS_LABELS[request.status],
    `${REQUEST_PRIORITY_LABELS[request.priority]} priority`,
    request.title,
  ];
  if (request.assignees.length)
    parts.push(`assigned to ${request.assignees.map((p) => p.name).join(', ')}`);
  if (request.dueDate) parts.push(`due ${formatDateOnly(request.dueDate)}`);
  return `- ${parts.join(' · ')}`;
}

/**
 * The Teevrakarya MCP server. Every tool calls the normal API with the user's personal access
 * token, so it can never do more than that person could in the web app. Write tools are marked
 * as such, so assistants ask before using them.
 */
export function createTeevrakaryaServer(api: ApiClient, options: ServerOptions): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        'Teevrakarya tracks client requests (keys like TK-12) from feedback to finished work. ' +
        'Start with list_projects. Everything you see and do follows the signed-in person’s role. ' +
        'Ask before using tools that change things (update_status, add_comment, link_commit, draft_requests_from_notes).',
    },
  );
  const web = options.webUrl.replace(/\/$/, '');
  const pollMs = options.pollMs ?? 1_500;
  const waitMs = options.waitMs ?? 30_000;
  const requestUrl = (projectId: string, key: string) =>
    `${web}/app/projects/${projectId}/board?request=${encodeURIComponent(key)}`;

  async function projects(): Promise<ProjectDto[]> {
    return (await api.get<{ projects: ProjectDto[] }>('/projects')).projects;
  }

  async function project(projectId: string | undefined): Promise<ProjectDto> {
    const all = await projects();
    if (projectId) {
      const found = all.find((item) => item.id === projectId);
      if (!found) throw new Error('Project not found. Use list_projects to see your projects.');
      return found;
    }
    if (all.length === 1 && all[0]) return all[0];
    if (all.length === 0) throw new Error('You are not in any project yet.');
    throw new Error(
      `You are in ${all.length} projects; pass projectId:\n${all.map((p) => `- ${p.name}: ${p.id}`).join('\n')}`,
    );
  }

  async function waitFor<T>(load: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
    const deadline = Date.now() + waitMs;
    let value = await load();
    while (!done(value) && Date.now() < deadline) {
      await sleep(pollMs);
      value = await load();
    }
    return value;
  }

  // ---- Reading ----

  server.registerTool(
    'list_projects',
    {
      title: 'List my projects',
      description: 'The projects you are in, with your role in each and their ids.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () =>
      run(async () => {
        const all = await projects();
        if (all.length === 0) return 'You are not in any project yet.';
        return all
          .map(
            (item) =>
              `- ${item.name} (${item.workspace.name}) · your role: ${PROJECT_ROLE_LABELS[item.role]} · id: ${item.id}`,
          )
          .join('\n');
      }),
  );

  server.registerTool(
    'list_my_requests',
    {
      title: 'List my requests',
      description:
        'For the team: requests assigned to you. For clients: requests you sent. Finished work is left out unless includeDone is true.',
      inputSchema: {
        projectId: projectIdSchema,
        includeDone: z.boolean().optional().describe('Also list done and accepted requests.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ projectId, includeDone }) =>
      run(async () => {
        const target = await project(projectId);
        const [{ user }, { requests }] = await Promise.all([
          api.get<{ user: UserDto }>('/me'),
          api.get<{ requests: RequestDto[] }>(`/projects/${target.id}/requests`),
        ]);
        const team = isTeamRole(target.role);
        const mine = requests.filter(
          (request) =>
            (team
              ? request.assignees.some((person) => person.id === user.id)
              : request.createdBy?.id === user.id) &&
            (includeDone || (request.status !== 'done' && request.status !== 'client_accepted')),
        );
        if (mine.length === 0) {
          return team ? 'Nothing is assigned to you right now.' : 'You have no open requests.';
        }
        return `${team ? 'Assigned to you' : 'Your requests'} in ${target.name}:\n${mine.map(requestLine).join('\n')}`;
      }),
  );

  server.registerTool(
    'get_request',
    {
      title: 'Get a request',
      description:
        'One request with its details, done-when checks, comments you can read and linked code (clients see a progress summary only).',
      inputSchema: { projectId: projectIdSchema, key: keySchema },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ projectId, key }) =>
      run(async () => {
        const target = await project(projectId);
        const base = `/projects/${target.id}/requests/${key.toUpperCase()}`;
        const [{ request }, { comments }, code] = await Promise.all([
          api.get<{ request: RequestDto }>(base),
          api.get<{ comments: CommentDto[] }>(`${base}/comments`),
          api.get<RequestCodeDto>(`${base}/code`).catch(() => null),
        ]);
        const lines = [
          `${request.key}: ${request.title}`,
          `Status: ${REQUEST_STATUS_LABELS[request.status]} · Type: ${REQUEST_TYPE_LABELS[request.type]} · Priority: ${REQUEST_PRIORITY_LABELS[request.priority]}${request.internal ? ' · Internal (team only)' : ''}`,
        ];
        if (request.assignees.length) {
          lines.push(`Assigned to: ${request.assignees.map((p) => p.name).join(', ')}`);
        }
        if (request.dueDate) lines.push(`Due: ${formatDateOnly(request.dueDate)}`);
        if (request.meeting) lines.push(`From the meeting: ${request.meeting.title}`);
        if (request.description) lines.push('', request.description);
        if (request.doneWhen.length) {
          lines.push('', 'Done when:', ...request.doneWhen.map((check) => `- ${check}`));
        }
        if (code) {
          if (code.links?.length) {
            lines.push(
              '',
              'Linked code:',
              ...code.links.map(
                (link) =>
                  `- ${link.repository.label} ${link.kind === 'commit' ? 'commit' : 'pull request'} ${link.shortRef} (${link.state}): ${link.title}`,
              ),
            );
          } else if (code.progress.length) {
            lines.push(
              '',
              'Progress by repository:',
              ...code.progress.map(
                (repo) => `- ${repo.label}: ${REPO_PROGRESS_LABELS[repo.progress]}`,
              ),
            );
          }
        }
        const visible = comments.filter((comment) => !comment.deleted).slice(-10);
        if (visible.length) {
          lines.push(
            '',
            'Latest comments:',
            ...visible.map(
              (comment) =>
                `- ${comment.author?.name ?? 'Deleted user'}${comment.visibility === 'team' ? ' (team only)' : ''}: ${comment.body}`,
            ),
          );
        }
        lines.push('', `Open in Teevrakarya: ${requestUrl(target.id, request.key)}`);
        return lines.join('\n');
      }),
  );

  server.registerTool(
    'get_progress',
    {
      title: 'Get project progress',
      description: 'Done and pending work per meeting, and what waits for you.',
      inputSchema: { projectId: projectIdSchema },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ projectId }) =>
      run(async () => {
        const target = await project(projectId);
        return progressText(
          target,
          (await api.get<{ progress: ProjectProgressDto }>(`/projects/${target.id}/progress`))
            .progress,
        );
      }),
  );

  server.registerTool(
    'write_daily_report',
    {
      title: 'Write a daily report',
      description:
        'Today’s priorities or today’s progress for your role, as short points ready for WhatsApp. Built only from what you may see.',
      inputSchema: {
        projectId: projectIdSchema,
        kind: z.enum(REPORT_KINDS).default('priorities').describe('priorities or progress'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ projectId, kind }) =>
      run(async () => {
        const target = await project(projectId);
        return report(target.id, kind);
      }),
  );

  // ---- Changing things (assistants should ask first) ----

  server.registerTool(
    'update_status',
    {
      title: 'Move a request',
      description:
        'Move a request to another column. Your role decides which moves are allowed. Reopening finished work needs a comment.',
      inputSchema: {
        projectId: projectIdSchema,
        key: keySchema,
        status: z.enum(REQUEST_STATUSES).describe('The new status.'),
        comment: z.string().trim().max(5_000).optional().describe('Required when reopening.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ projectId, key, status, comment }) =>
      run(async () => {
        const target = await project(projectId);
        const base = `/projects/${target.id}/requests/${key.toUpperCase()}`;
        const { request } = await api.get<{ request: RequestDto }>(base);
        const moved = await api.post<{ request: RequestDto }>(`${base}/move`, {
          version: request.version,
          status,
          ...(comment ? { comment } : {}),
        });
        return `${moved.request.key} is now ${REQUEST_STATUS_LABELS[moved.request.status]}.`;
      }),
  );

  server.registerTool(
    'add_comment',
    {
      title: 'Comment on a request',
      description:
        'Add a comment. Shared comments are seen by everyone in the project, clients included; team-only comments are for the team.',
      inputSchema: {
        projectId: projectIdSchema,
        key: keySchema,
        body: z.string().trim().min(1).max(5_000).describe('The comment.'),
        teamOnly: z.boolean().optional().describe('Team-only (never shown to clients).'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ projectId, key, body, teamOnly }) =>
      run(async () => {
        const target = await project(projectId);
        await api.post(`/projects/${target.id}/requests/${key.toUpperCase()}/comments`, {
          body,
          visibility: teamOnly ? 'team' : 'shared',
        });
        return `Comment added to ${key.toUpperCase()}${teamOnly ? ' (team only)' : ''}.`;
      }),
  );

  server.registerTool(
    'link_commit',
    {
      title: 'Link a commit or pull request',
      description:
        'Link a commit (by SHA) or a pull request (by number, like #42) in a connected repository to a request.',
      inputSchema: {
        projectId: projectIdSchema,
        key: keySchema,
        repository: z
          .string()
          .trim()
          .min(1)
          .describe('The repository label or full name, e.g. "Web app" or acme/web.'),
        ref: z
          .string()
          .trim()
          .min(1)
          .max(40)
          .describe('A commit SHA (7+ characters) or a pull request number.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    ({ projectId, key, repository, ref }) =>
      run(async () => {
        const target = await project(projectId);
        const { repositories } = await api.get<{ repositories: RepositoryDto[] }>(
          `/projects/${target.id}/repositories`,
        );
        const wanted = repository.toLowerCase();
        const repo = repositories.find(
          (item) =>
            !item.disconnectedAt &&
            (item.label.toLowerCase() === wanted ||
              item.fullName.toLowerCase() === wanted ||
              item.id === repository),
        );
        if (!repo) {
          throw new Error(
            `No connected repository called “${repository}”. Connected: ${
              repositories
                .filter((item) => !item.disconnectedAt)
                .map((item) => `${item.label} (${item.fullName})`)
                .join(', ') || 'none'
            }.`,
          );
        }
        const pullRequest = /^#?\d{1,7}$/.test(ref);
        await api.post(`/projects/${target.id}/requests/${key.toUpperCase()}/code`, {
          repositoryId: repo.id,
          kind: pullRequest ? 'pull_request' : 'commit',
          ref,
        });
        return `${pullRequest ? `Pull request ${ref.startsWith('#') ? ref : `#${ref}`}` : `Commit ${ref.slice(0, 7)}`} in ${repo.label} is now linked to ${key.toUpperCase()}.`;
      }),
  );

  server.registerTool(
    'draft_requests_from_notes',
    {
      title: 'Turn notes into draft requests',
      description:
        'Send meeting or client notes as feedback. Teevrakarya splits them into draft requests; nothing becomes a request until the author checks the drafts in the web app.',
      inputSchema: {
        projectId: projectIdSchema,
        notes: z
          .string()
          .trim()
          .min(3)
          .max(20_000)
          .describe('The notes, one point per line works best.'),
        meetingId: z
          .string()
          .regex(/^[a-f\d]{24}$/i)
          .optional()
          .describe('Group them under this meeting.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    ({ projectId, notes, meetingId }) =>
      run(async () => {
        const target = await project(projectId);
        const { feedback } = await api.post<{ feedback: FeedbackDto }>(
          `/projects/${target.id}/feedback`,
          { notes, ...(meetingId ? { meetingId } : {}) },
        );
        const link = `${web}/app/projects/${target.id}/feedback/${feedback.id}`;
        const ready = await waitFor(
          async () =>
            (
              await api.get<{ feedback: FeedbackDto }>(
                `/projects/${target.id}/feedback/${feedback.id}`,
              )
            ).feedback,
          (value) => !['queued', 'processing'].includes(value.status),
        );
        if (ready.status !== 'ready') {
          return ready.status === 'failed'
            ? `The notes could not be read. Try again in the web app: ${link}`
            : `The notes were sent and are still being read. Check the drafts here: ${link}`;
        }
        const drafts = ready.drafts.map(
          (draft) =>
            `- ${REQUEST_TYPE_LABELS[draft.type]}: ${draft.title}${draft.duplicateOf ? ` (looks like ${draft.duplicateOf.key})` : ''}`,
        );
        return [
          `${drafts.length} draft ${drafts.length === 1 ? 'request' : 'requests'}:`,
          ...drafts,
          '',
          `Nothing is created yet: check and create them here: ${link}`,
        ].join('\n');
      }),
  );

  // ---- Resources ----

  const listProjects = async () => ({
    resources: (await projects()).map((item) => ({
      uri: `teevrakarya://projects/${item.id}/summary`,
      name: `${item.name}: summary`,
      mimeType: 'text/markdown',
    })),
  });

  server.registerResource(
    'project_summary',
    new ResourceTemplate('teevrakarya://projects/{projectId}/summary', { list: listProjects }),
    {
      title: 'Project summary',
      description: 'Progress per meeting and what waits for you.',
      mimeType: 'text/markdown',
    },
    async (uri, { projectId }) => {
      const target = await project(String(projectId));
      const progress = (
        await api.get<{ progress: ProjectProgressDto }>(`/projects/${target.id}/progress`)
      ).progress;
      return {
        contents: [
          { uri: uri.href, mimeType: 'text/markdown', text: progressText(target, progress) },
        ],
      };
    },
  );

  server.registerResource(
    'todays_report',
    new ResourceTemplate('teevrakarya://projects/{projectId}/report/today', {
      list: async () => ({
        resources: (await projects()).map((item) => ({
          uri: `teevrakarya://projects/${item.id}/report/today`,
          name: `${item.name}: today’s priorities`,
          mimeType: 'text/plain',
        })),
      }),
    }),
    {
      title: 'Today’s report',
      description: 'Today’s priorities for your role (written when you open it).',
      mimeType: 'text/plain',
    },
    async (uri, { projectId }) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: 'text/plain',
          text: await report(String(projectId), 'priorities'),
        },
      ],
    }),
  );

  async function report(projectId: string, kind: 'priorities' | 'progress'): Promise<string> {
    const { answer } = await api.post<{ answer: AssistantAnswerDto }>(
      `/projects/${projectId}/assistant/reports`,
      { kind },
    );
    const ready = await waitFor(
      async () =>
        (
          await api.get<{ answer: AssistantAnswerDto }>(
            `/projects/${projectId}/assistant/answers/${answer.id}`,
          )
        ).answer,
      (value) => value.status === 'ready' || value.status === 'failed',
    );
    if (ready.status === 'ready' && ready.answer) return ready.answer;
    if (ready.status === 'failed')
      throw new Error(ready.answer ?? 'The report could not be written.');
    return `The report is still being written. Open the Assistant tab: ${web}/app/projects/${projectId}/assistant`;
  }

  return server;
}

function progressText(project: ProjectDto, progress: ProjectProgressDto): string {
  const done = (counts: { done: number; accepted: number }) => counts.done + counts.accepted;
  const lines = [
    `# ${project.name}`,
    '',
    `${done(progress.overall)} of ${progress.overall.total} requests done (${progress.overall.accepted} accepted by the client, ${progress.overall.working} in progress, ${progress.overall.requested} waiting).`,
  ];
  if (progress.meetings.length) {
    lines.push(
      '',
      '## By meeting',
      ...progress.meetings.map(
        (meeting) =>
          `- ${meeting.title}${meeting.date ? ` (${formatDateOnly(meeting.date)})` : ''}: ${done(meeting)} of ${meeting.total} done`,
      ),
    );
  }
  for (const group of progress.attention) {
    lines.push(
      '',
      `## ${group.title}`,
      ...group.requests.map(
        (request) => `- ${request.key} ${request.title} (${REQUEST_STATUS_LABELS[request.status]})`,
      ),
    );
  }
  if (progress.latestRelease) {
    lines.push('', `Latest release notes: ${progress.latestRelease.title}`);
  }
  return lines.join('\n');
}
