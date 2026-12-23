import { describe, expect, it } from 'vitest';
import {
  askQuestionSchema,
  parseAssistantReply,
  parseReportReply,
  whatsappShareUrl,
} from './assistant';

const allowed = new Set(['TK-1', 'TK-2']);

describe('assistant replies', () => {
  it('keeps only citations that were in the data', () => {
    const parsed = parseAssistantReply(
      '```json\n{"answer":"TK-1 is in review; TK-7 is secret.","keys":["TK-1","TK-7",3]}\n```',
      allowed,
    );
    expect(parsed).toEqual({ answer: 'TK-1 is in review; TK-7 is secret.', keys: ['TK-1'] });
  });

  it('picks up keys mentioned in the answer text too', () => {
    expect(parseAssistantReply('{"answer":"Start with TK-2."}', allowed)?.keys).toEqual(['TK-2']);
  });

  it('rejects unusable replies and caps long ones', () => {
    expect(parseAssistantReply('no json here', allowed)).toBeNull();
    expect(parseAssistantReply('{"answer":""}', allowed)).toBeNull();
    expect(parseAssistantReply('{"text":"wrong shape"}', allowed)).toBeNull();
    const long = parseAssistantReply(JSON.stringify({ answer: 'word '.repeat(600) }), allowed);
    expect(long?.answer.length).toBeLessThanOrEqual(1_500);
  });
});

describe('report replies', () => {
  it('accepts short lines that stick to the facts', () => {
    expect(
      parseReportReply('{"lines":["• TK-1 is done","TK-2 moved to review"]}', allowed),
    ).toEqual(['TK-1 is done', 'TK-2 moved to review']);
  });

  it('rejects lines that mention requests that were not in the facts', () => {
    expect(parseReportReply('{"lines":["TK-1 done","TK-9 done"]}', allowed)).toBeNull();
    expect(parseReportReply('{"lines":[]}', allowed)).toBeNull();
  });

  it('keeps at most 14 lines', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`);
    expect(parseReportReply(JSON.stringify({ lines }), allowed)).toHaveLength(14);
  });
});

describe('assistant input', () => {
  it('validates questions and builds WhatsApp links', () => {
    expect(askQuestionSchema.safeParse({ question: 'hi' }).success).toBe(false);
    expect(askQuestionSchema.safeParse({ question: 'What is left?' }).success).toBe(true);
    expect(whatsappShareUrl('*Done* TK-1 & more')).toBe(
      'https://wa.me/?text=*Done*%20TK-1%20%26%20more',
    );
  });
});
