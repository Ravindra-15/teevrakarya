import { describe, expect, it } from 'vitest';
import {
  createReleaseNoteSchema,
  defaultReleaseTitle,
  parseReleaseReply,
  releaseNoteText,
} from './portal';
import { createCommentSchema } from './schemas/requests';

describe('release notes', () => {
  it('accepts a period of up to 92 days, start before end', () => {
    expect(
      createReleaseNoteSchema.safeParse({ from: '2026-12-01', to: '2026-12-23' }).success,
    ).toBe(true);
    expect(
      createReleaseNoteSchema.safeParse({ from: '2026-12-23', to: '2026-12-01' }).success,
    ).toBe(false);
    expect(
      createReleaseNoteSchema.safeParse({ from: '2026-01-01', to: '2026-12-01' }).success,
    ).toBe(false);
  });

  it('writes WhatsApp-ready text grouped as New, Improved and Fixed', () => {
    const text = releaseNoteText({
      title: defaultReleaseTitle('2026-12-01', '2026-12-23'),
      intro: 'Here is what changed.',
      items: [
        { key: 'TK-2', type: 'bug', line: 'Coupons now lower the total' },
        { key: 'TK-1', type: 'feature', line: 'Chat with us on WhatsApp' },
      ],
    });
    expect(text).toBe(
      [
        "*What's new · 01 Dec 2026 – 23 Dec 2026*",
        '',
        'Here is what changed.',
        '',
        '*New*',
        '• Chat with us on WhatsApp',
        '',
        '*Fixed*',
        '• Coupons now lower the total',
      ].join('\n'),
    );
  });

  it('accepts AI wording only when it keeps exactly the same requests', () => {
    const keys = ['TK-1', 'TK-2'];
    const good = JSON.stringify({
      intro: 'A smoother checkout.',
      items: [
        { key: 'TK-1', line: 'You can now chat with us on WhatsApp' },
        { key: 'TK-2', line: 'Coupon codes lower the total correctly' },
      ],
    });
    expect(parseReleaseReply(good, keys)?.lines.get('TK-2')).toBe(
      'Coupon codes lower the total correctly',
    );
    // A missing request, an extra one, or another key inside a line is rejected.
    expect(
      parseReleaseReply(JSON.stringify({ items: [{ key: 'TK-1', line: 'Chat' }] }), keys),
    ).toBeNull();
    expect(
      parseReleaseReply(
        JSON.stringify({
          items: [
            { key: 'TK-1', line: 'Chat on WhatsApp, see TK-9' },
            { key: 'TK-2', line: 'Coupons fixed' },
          ],
        }),
        keys,
      ),
    ).toBeNull();
    expect(parseReleaseReply('Sure! Here you go', keys)).toBeNull();
  });
});

describe('comments', () => {
  it('keeps mentions unique and limited', () => {
    const id = 'a'.repeat(24);
    const parsed = createCommentSchema.parse({
      body: 'Hi',
      visibility: 'shared',
      mentions: [id, id.toUpperCase()],
    });
    expect(parsed.mentions).toEqual([id]);
    expect(
      createCommentSchema.safeParse({
        body: 'Hi',
        visibility: 'shared',
        mentions: Array.from({ length: 11 }, (_, i) => i.toString(16).padStart(24, '0')),
      }).success,
    ).toBe(false);
  });
});
