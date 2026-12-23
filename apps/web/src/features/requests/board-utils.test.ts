import type { HistoryEventDto, RequestDto } from '@teevrakarya/shared';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_FILTERS,
  filterRequests,
  groupByStatus,
  hasActiveFilters,
  rankAt,
  rankBetween,
} from './board-utils';
import { describeEvent } from './history-text';

function request(overrides: Partial<RequestDto>): RequestDto {
  return {
    id: overrides.key ?? 'id',
    key: 'TK-1',
    number: 1,
    title: 'Fix checkout',
    description: '',
    type: 'bug',
    priority: 'medium',
    status: 'requested',
    internal: false,
    assignees: [],
    dueDate: null,
    meeting: null,
    createdBy: null,
    createdByRole: 'client_owner',
    needsConfirmation: false,
    confirmedAt: null,
    approvedAt: null,
    doneAt: null,
    acceptedAt: null,
    reopenCount: 0,
    doneWhen: [],
    suggestedPriority: null,
    feedbackId: null,
    code: { commits: 0, pullRequests: 0, progress: 'none' },
    rank: 0,
    version: 0,
    archivedAt: null,
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
    commentCount: 0,
    can: {
      edit: false,
      assign: false,
      setPriority: false,
      confirm: false,
      archive: false,
      editCommercial: false,
      commentShared: true,
      commentTeam: false,
      moveTo: [],
    },
    ...overrides,
  };
}

describe('board columns', () => {
  it('groups cards by status in rank order', () => {
    const columns = groupByStatus([
      request({ key: 'TK-2', status: 'approved', rank: 20 }),
      request({ key: 'TK-1', status: 'approved', rank: 10 }),
      request({ key: 'TK-3', status: 'done', rank: 5 }),
    ]);
    expect(columns.approved.map((r) => r.key)).toEqual(['TK-1', 'TK-2']);
    expect(columns.done).toHaveLength(1);
    expect(columns.requested).toEqual([]);
  });

  it('computes ranks between neighbours and at the ends', () => {
    expect(rankBetween()).toBe(0);
    expect(rankBetween(undefined, 100)).toBe(-924);
    expect(rankBetween(100)).toBe(1124);
    expect(rankBetween(100, 200)).toBe(150);
    const column = [request({ key: 'TK-1', rank: 10 }), request({ key: 'TK-2', rank: 30 })];
    expect(rankAt(column, 1)).toBe(20);
    expect(rankAt(column, 0)).toBeLessThan(10);
    expect(rankAt(column, 2)).toBeGreaterThan(30);
  });
});

describe('filters', () => {
  const requests = [
    request({
      key: 'TK-1',
      title: 'Fix checkout',
      type: 'bug',
      assignees: [{ id: 'u1', name: 'Asha' }],
    }),
    request({
      key: 'TK-2',
      title: 'Dark mode',
      type: 'feature',
      meeting: { id: 'm1', title: 'Demo', date: '2026-12-19' },
    }),
  ];

  it('search by key or title, type, person and meeting', () => {
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, search: 'tk-2' }).map((r) => r.key),
    ).toEqual(['TK-2']);
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, search: 'checkout' }).map((r) => r.key),
    ).toEqual(['TK-1']);
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, type: 'feature' }).map((r) => r.key),
    ).toEqual(['TK-2']);
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, assignee: 'u1' }).map((r) => r.key),
    ).toEqual(['TK-1']);
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, assignee: 'unassigned' }).map((r) => r.key),
    ).toEqual(['TK-2']);
    expect(filterRequests(requests, { ...EMPTY_FILTERS, meeting: 'm1' }).map((r) => r.key)).toEqual(
      ['TK-2'],
    );
    expect(
      filterRequests(requests, { ...EMPTY_FILTERS, meeting: 'none' }).map((r) => r.key),
    ).toEqual(['TK-1']);
    expect(hasActiveFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasActiveFilters({ ...EMPTY_FILTERS, type: 'bug' })).toBe(true);
  });
});

describe('history sentences', () => {
  const event = (action: string, extra: Partial<HistoryEventDto> = {}): HistoryEventDto => ({
    id: '1',
    action,
    actor: null,
    actorRole: null,
    via: 'web',
    targetType: 'request',
    targetLabel: 'TK-3',
    before: null,
    after: null,
    at: '2026-12-23T00:00:00.000Z',
    ...extra,
  });

  it('describes common events in plain words', () => {
    expect(
      describeEvent(
        event('request.moved', {
          before: { status: 'approved' },
          after: { status: 'in_progress' },
        }),
      ),
    ).toBe('moved TK-3 from Approved to In progress');
    expect(
      describeEvent(
        event('request.updated', { after: { priority: 'high', dueDate: '2026-12-30' } }),
      ),
    ).toBe('changed the priority, due date of TK-3');
    expect(describeEvent(event('comment.created', { after: { visibility: 'team' } }))).toBe(
      'commented on TK-3 (team only)',
    );
    expect(describeEvent(event('invite.accepted', { after: { role: 'client_owner' } }))).toBe(
      'joined the project as client owner',
    );
    expect(describeEvent(event('something.new'))).toBe('something new');
  });
});

describe('feedback history entries', () => {
  const event = (action: string, after: Record<string, unknown>): HistoryEventDto => ({
    id: 'e',
    action,
    actor: null,
    actorRole: null,
    via: 'system',
    targetType: 'feedback',
    targetLabel: 'Feedback',
    before: null,
    after,
    at: '2026-12-23T00:00:00.000Z',
  });

  it('describes feedback and screenshot events in plain words', () => {
    expect(describeEvent(event('feedback.submitted', { screenshots: 2 }))).toBe(
      'sent feedback with 2 screenshots',
    );
    expect(describeEvent(event('feedback.submitted', { screenshots: 0 }))).toBe('sent feedback');
    expect(describeEvent(event('feedback.processed', { drafts: 1 }))).toBe(
      'split feedback into 1 draft request',
    );
    expect(describeEvent(event('upload.flagged', {}))).toContain('invoice or bank document');
    expect(
      describeEvent({
        ...event('request.created', { title: 'Fix it', fromFeedback: true }),
        targetLabel: 'TK-9',
      }),
    ).toBe('created TK-9 from feedback: “Fix it”');
  });
});
