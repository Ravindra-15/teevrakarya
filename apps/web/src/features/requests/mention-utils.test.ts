import { describe, expect, it } from 'vitest';
import { activeMention, insertMention, keptMentions, mentionParts } from './mention-utils';

const asha = { id: '1', name: 'Asha Verma' };
const ravi = { id: '2', name: 'Ravi' };

describe('mentions', () => {
  it('finds the @word being typed, but not inside an email address', () => {
    expect(activeMention('Hi @as', 6)).toEqual({ start: 3, query: 'as' });
    expect(activeMention('@', 1)).toEqual({ start: 0, query: '' });
    expect(activeMention('mail me@work', 12)).toBeNull();
    expect(activeMention('Hi @asha done', 13)).toBeNull();
  });

  it('inserts the full name and moves the caret after it', () => {
    const text = 'Hi @as please check';
    expect(insertMention(text, { start: 3, query: 'as' }, 'Asha Verma', 6)).toEqual({
      text: 'Hi @Asha Verma please check',
      caret: 14,
    });
    expect(insertMention('@r', { start: 0, query: 'r' }, 'Ravi', 2)).toEqual({
      text: '@Ravi ',
      caret: 6,
    });
  });

  it('keeps only mentions still in the text', () => {
    expect(keptMentions('Thanks @Asha Verma', [asha, ravi])).toEqual(['1']);
  });

  it('splits a comment into text and mentions, preferring the longest name', () => {
    expect(mentionParts('Hi @Asha Verma and @Ravi!', [ravi, asha])).toEqual([
      { text: 'Hi ' },
      { text: '@Asha Verma', person: asha },
      { text: ' and ' },
      { text: '@Ravi', person: ravi },
      { text: '!' },
    ]);
    expect(mentionParts('No mentions', [asha])).toEqual([{ text: 'No mentions' }]);
  });
});
