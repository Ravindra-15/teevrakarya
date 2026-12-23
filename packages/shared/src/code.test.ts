import { describe, expect, it } from 'vitest';
import {
  BRANCH_PATTERN,
  allReposDone,
  canLinkCode,
  canSeeCode,
  canSetRepoNeeds,
  codeMoveTarget,
  findRequestNumbers,
  repoProgressOf,
} from './code';
import { manualCodeLinkSchema } from './schemas/code';

describe('finding request keys in code', () => {
  it('reads keys from messages, titles and branch names', () => {
    expect(findRequestNumbers('Fix coupon total (TK-12)', 'TK')).toEqual([12]);
    expect(findRequestNumbers('feature/TK-7-login-page', 'TK')).toEqual([7]);
    expect(findRequestNumbers('[tk-3] lower case works; TK-3 again; TK-41,TK-5', 'TK')).toEqual([
      3, 41, 5,
    ]);
  });

  it('ignores look-alikes and other prefixes', () => {
    expect(findRequestNumbers('ATK-12 and TK-0 and TK12 and TK-1234567890', 'TK')).toEqual([]);
    expect(findRequestNumbers('AB-4 and TK-2', 'AB')).toEqual([4]);
    expect(findRequestNumbers('TK-9', 'T.')).toEqual([]);
  });

  it('caps the number of keys per text', () => {
    const text = Array.from({ length: 30 }, (_, i) => `TK-${i + 1}`).join(' ');
    expect(findRequestNumbers(text, 'TK')).toHaveLength(20);
  });
});

describe('who sees and links code', () => {
  it('the team sees code; clients get a summary', () => {
    expect(canSeeCode('developer')).toBe(true);
    expect(canSeeCode('client_owner')).toBe(false);
    expect(canSeeCode('client_member')).toBe(false);
  });

  it('PMs and leads link anything; developers only their own work', () => {
    expect(canLinkCode({ role: 'tech_lead', isAssignee: false })).toBe(true);
    expect(canLinkCode({ role: 'developer', isAssignee: true })).toBe(true);
    expect(canLinkCode({ role: 'developer', isAssignee: false })).toBe(false);
    expect(canLinkCode({ role: 'client_owner', isAssignee: true })).toBe(false);
    expect(canSetRepoNeeds('project_manager')).toBe(true);
    expect(canSetRepoNeeds('developer')).toBe(false);
  });
});

describe('repository progress', () => {
  const link = (kind: 'commit' | 'pull_request', state: string, merged = false) => ({
    kind,
    state: state as 'linked',
    mergedIntoDoneBranch: merged,
  });

  it('follows the furthest linked change', () => {
    expect(repoProgressOf({ notNeeded: false, links: [] })).toBe('waiting');
    expect(repoProgressOf({ notNeeded: false, links: [link('commit', 'linked')] })).toBe('working');
    expect(
      repoProgressOf({
        notNeeded: false,
        links: [link('commit', 'linked'), link('pull_request', 'open')],
      }),
    ).toBe('in_review');
    expect(
      repoProgressOf({ notNeeded: false, links: [link('pull_request', 'merged', true)] }),
    ).toBe('merged');
    expect(repoProgressOf({ notNeeded: true, links: [link('commit', 'linked')] })).toBe(
      'not_needed',
    );
  });

  it('ignores removed, dismissed and suggested links, and merges into other branches', () => {
    expect(repoProgressOf({ notNeeded: false, links: [link('commit', 'removed')] })).toBe(
      'waiting',
    );
    expect(repoProgressOf({ notNeeded: false, links: [link('commit', 'dismissed')] })).toBe(
      'waiting',
    );
    expect(
      repoProgressOf({ notNeeded: false, links: [link('pull_request', 'merged', false)] }),
    ).toBe('working');
  });

  it('is done only when every needed repository is merged or not needed', () => {
    expect(allReposDone(['merged', 'merged'])).toBe(true);
    expect(allReposDone(['merged', 'not_needed'])).toBe(true);
    expect(allReposDone(['merged', 'in_review'])).toBe(false);
    expect(allReposDone(['not_needed'])).toBe(false);
    expect(allReposDone([])).toBe(false);
  });
});

describe('automatic moves', () => {
  it('moves forward only', () => {
    expect(codeMoveTarget({ status: 'approved', signal: 'commit', allDone: false })).toBe(
      'in_progress',
    );
    expect(codeMoveTarget({ status: 'in_review', signal: 'commit', allDone: false })).toBeNull();
    expect(
      codeMoveTarget({ status: 'in_progress', signal: 'pull_request_open', allDone: false }),
    ).toBe('in_review');
    expect(codeMoveTarget({ status: 'in_review', signal: 'merged', allDone: true })).toBe('done');
    expect(codeMoveTarget({ status: 'in_progress', signal: 'merged', allDone: false })).toBe(
      'in_review',
    );
  });

  it('never touches unapproved, finished or accepted work', () => {
    for (const status of ['requested', 'done', 'client_accepted'] as const) {
      for (const signal of ['commit', 'pull_request_open', 'merged'] as const) {
        expect(codeMoveTarget({ status, signal, allDone: true }), `${status} ${signal}`).toBeNull();
      }
    }
  });
});

describe('code schemas', () => {
  it('validates branch names', () => {
    for (const ok of ['main', 'release/2.4', 'feature/TK-12_login']) {
      expect(BRANCH_PATTERN.test(ok), ok).toBe(true);
    }
    for (const bad of ['', '/main', 'main/', 'a..b', 'has space', 'x~1', '.hidden']) {
      expect(BRANCH_PATTERN.test(bad), bad).toBe(false);
    }
  });

  it('accepts commit SHAs and pull request numbers only', () => {
    const repositoryId = '64b7f0c2a1b2c3d4e5f60718';
    expect(
      manualCodeLinkSchema.safeParse({ repositoryId, kind: 'commit', ref: 'a1b2c3d' }).success,
    ).toBe(true);
    expect(
      manualCodeLinkSchema.safeParse({ repositoryId, kind: 'commit', ref: 'xyz' }).success,
    ).toBe(false);
    expect(
      manualCodeLinkSchema.safeParse({ repositoryId, kind: 'pull_request', ref: '#42' }).success,
    ).toBe(true);
    expect(
      manualCodeLinkSchema.safeParse({ repositoryId, kind: 'pull_request', ref: 'abc' }).success,
    ).toBe(false);
  });
});
