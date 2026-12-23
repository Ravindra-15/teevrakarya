import { describe, expect, it } from 'vitest';
import {
  canConvertDrafts,
  canDeleteFeedback,
  canSeeHeldUploads,
  canViewFeedback,
  extractJson,
  findLikelyDuplicate,
  guessPriority,
  guessRequestType,
  parseAiDrafts,
  plainDrafts,
  titleSimilarity,
} from './intake';

describe('who sees feedback', () => {
  it('authors, project managers, and the client owner for the client side', () => {
    expect(canViewFeedback({ role: 'developer', isAuthor: true, authorRole: 'developer' })).toBe(
      true,
    );
    expect(
      canViewFeedback({ role: 'project_manager', isAuthor: false, authorRole: 'tech_lead' }),
    ).toBe(true);
    expect(
      canViewFeedback({ role: 'client_owner', isAuthor: false, authorRole: 'client_member' }),
    ).toBe(true);
    expect(
      canViewFeedback({ role: 'client_owner', isAuthor: false, authorRole: 'tech_lead' }),
    ).toBe(false);
    expect(
      canViewFeedback({ role: 'tech_lead', isAuthor: false, authorRole: 'client_member' }),
    ).toBe(false);
    expect(
      canViewFeedback({ role: 'client_member', isAuthor: false, authorRole: 'client_owner' }),
    ).toBe(false);
  });

  it('held-back screenshots are for project managers only', () => {
    expect(canSeeHeldUploads('project_manager')).toBe(true);
    for (const role of ['tech_lead', 'developer', 'client_owner', 'client_member'] as const) {
      expect(canSeeHeldUploads(role)).toBe(false);
    }
  });

  it('only the author converts drafts; the author or a PM deletes', () => {
    expect(canConvertDrafts({ role: 'client_member', isAuthor: true })).toBe(true);
    expect(canConvertDrafts({ role: 'project_manager', isAuthor: false })).toBe(false);
    // Someone who lost the right to send feedback cannot act on old drafts.
    expect(canConvertDrafts({ role: 'developer', isAuthor: true })).toBe(false);
    expect(canDeleteFeedback({ role: 'project_manager', isAuthor: false })).toBe(true);
    expect(canDeleteFeedback({ role: 'client_owner', isAuthor: false })).toBe(false);
  });
});

describe('plain drafts (no AI)', () => {
  it('makes one draft per bullet, using headings for context and skipping greetings', () => {
    const drafts = plainDrafts({
      notes: [
        'Hi team,',
        'Homepage:',
        '- logo is too small on phones',
        '- Add a WhatsApp chat button. It should open the chat',
        '  with our sales number.',
        '',
        'Checkout',
        '1) Payment fails with an error on UPI — urgent',
        '',
        'The footer has a typo.',
        'Thanks',
      ].join('\n'),
      screenshots: [],
    });
    expect(drafts.map((d) => d.title)).toEqual([
      'Homepage: Logo is too small on phones',
      'Homepage: Add a WhatsApp chat button',
      'Checkout: Payment fails with an error on UPI — urgent',
      'The footer has a typo',
    ]);
    expect(drafts[1]?.description).toBe(
      'Add a WhatsApp chat button. It should open the chat\nwith our sales number.',
    );
    expect(drafts[1]?.type).toBe('feature');
    expect(drafts[2]).toMatchObject({ type: 'bug', priority: 'urgent' });
  });

  it('does not glue a long preamble onto every title', () => {
    const drafts = plainDrafts({
      notes: 'From the 19 Dec demo:\n- Pay now button is broken\n- Add a size guide',
      screenshots: [],
    });
    expect(drafts.map((d) => d.title)).toEqual(['Pay now button is broken', 'Add a size guide']);
  });

  it('uses paragraphs when there are no bullets', () => {
    const drafts = plainDrafts({
      notes: 'Make the header sticky.\n\nThe search results should show prices.',
      screenshots: [],
    });
    expect(drafts.map((d) => d.title)).toEqual([
      'Make the header sticky',
      'The search results should show prices',
    ]);
  });

  it('falls back to one draft per screenshot when there are no notes', () => {
    const drafts = plainDrafts({ notes: '', screenshots: ['Pay now button greyed out', ''] });
    expect(drafts).toHaveLength(2);
    expect(drafts[0]?.title).toBe('Feedback from screenshot 1');
    expect(drafts[0]?.description).toContain('Pay now button greyed out');
    expect(drafts[1]?.description).toContain('Describe what needs to change');
  });

  it('caps very long notes at 20 drafts with short titles', () => {
    const notes = Array.from({ length: 30 }, (_, i) => `- Item ${i} ${'word '.repeat(40)}`).join(
      '\n',
    );
    const drafts = plainDrafts({ notes, screenshots: [] });
    expect(drafts).toHaveLength(20);
    expect(drafts.every((d) => d.title.length <= 120)).toBe(true);
  });

  it('guesses type and priority from keywords', () => {
    expect(guessRequestType('The page crashes on load')).toBe('bug');
    expect(guessRequestType('Add an export to Excel option')).toBe('feature');
    expect(guessRequestType('Make the button blue')).toBe('change');
    expect(guessPriority('This is a blocker for launch')).toBe('urgent');
    expect(guessPriority('Minor: nice to have')).toBe('low');
    expect(guessPriority('Needed before the demo')).toBe('high');
  });
});

describe('duplicate check', () => {
  it('spots requests that say the same thing', () => {
    // {login, button, safari} vs {login, button, broken, safari}: 2 × 3 / 7.
    expect(
      titleSimilarity('Fix the login button on Safari', 'Login button broken on Safari'),
    ).toBeCloseTo(0.857, 3);
    expect(titleSimilarity('Add dark mode', 'Fix checkout totals')).toBe(0);
    const match = findLikelyDuplicate('Login button on Safari does nothing', [
      { key: 'TK-1', title: 'Change the footer colour' },
      { key: 'TK-2', title: 'Fix the login button on Safari' },
    ]);
    expect(match?.key).toBe('TK-2');
  });
});

describe('AI output validation', () => {
  it('reads JSON from code fences or surrounding text', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here you go: {"a":[1]} hope it helps')).toEqual({ a: [1] });
    expect(extractJson('no json at all')).toBeUndefined();
  });

  it('cleans each draft and drops unusable ones', () => {
    const drafts = parseAiDrafts(
      JSON.stringify({
        requests: [
          {
            title: '  refund to card 4111 1111 1111 1111  ',
            type: 'Defect',
            priority: 'Critical',
            doneWhen: ['Works', '', 7, 'Also works'],
            extra: 'ignored',
          },
          { title: 'ok' },
          'not an object',
        ],
      }),
    );
    expect(drafts).toEqual([
      {
        title: 'Refund to card [card number removed]',
        description: '',
        type: 'bug',
        priority: 'urgent',
        doneWhen: ['Works', 'Also works'],
      },
    ]);
  });

  it('accepts a bare array and an honest empty answer', () => {
    expect(parseAiDrafts('[{"title":"Do the thing"}]')).toHaveLength(1);
    expect(parseAiDrafts('{"requests":[]}')).toEqual([]);
  });

  it('rejects answers in the wrong shape', () => {
    expect(parseAiDrafts('{"tasks":[{"title":"x"}]}')).toBeNull();
    expect(parseAiDrafts('{"requests":[{"title":"a"}]}')).toBeNull();
    expect(parseAiDrafts('I could not do that')).toBeNull();
  });
});
