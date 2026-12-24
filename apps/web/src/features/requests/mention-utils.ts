import { ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES, type PersonRef } from '@teevrakarya/shared';

export interface MentionQuery {
  /** Where the "@" is in the text. */
  start: number;
  /** What was typed after it. */
  query: string;
}

/** The @word being typed just before the caret, if any. */
export function activeMention(text: string, caret: number): MentionQuery | null {
  const match = /(^|\s)@([\p{L}\p{N}._-]{0,30})$/u.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[2] ?? '';
  return { start: caret - query.length - 1, query };
}

/** Replaces the @word with the person's full name and returns the new text and caret. */
export function insertMention(
  text: string,
  mention: MentionQuery,
  name: string,
  caret: number,
): { text: string; caret: number } {
  const after = text.slice(caret);
  const insert = /^\s/.test(after) ? `@${name}` : `@${name} `;
  return {
    text: text.slice(0, mention.start) + insert + text.slice(caret),
    caret: mention.start + insert.length,
  };
}

/** People picked from the list whose @Name is still in the text (it may have been deleted). */
export function keptMentions(text: string, people: readonly PersonRef[]): string[] {
  return [...new Set(people.filter((person) => text.includes(`@${person.name}`)).map((p) => p.id))];
}

/** Splits a comment into plain text and @mentions of the people the server confirmed. */
export function mentionParts(
  body: string,
  people: readonly PersonRef[],
): { text: string; person?: PersonRef }[] {
  const names = [...people].sort((a, b) => b.name.length - a.name.length);
  const parts: { text: string; person?: PersonRef }[] = [];
  let rest = body;
  while (rest) {
    let best: { index: number; person: PersonRef } | null = null;
    for (const person of names) {
      const index = rest.indexOf(`@${person.name}`);
      if (index !== -1 && (!best || index < best.index)) best = { index, person };
    }
    if (!best) {
      parts.push({ text: rest });
      break;
    }
    if (best.index > 0) parts.push({ text: rest.slice(0, best.index) });
    parts.push({ text: `@${best.person.name}`, person: best.person });
    rest = rest.slice(best.index + best.person.name.length + 1);
  }
  return parts;
}

const MAX_MB = MAX_UPLOAD_BYTES / (1024 * 1024);

/** Why a screenshot cannot be attached, or null when it can. The server checks again. */
export function screenshotProblem(file: File): string | null {
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(file.type)) {
    return `“${file.name}” is not a PNG, JPEG or WebP image.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) return `“${file.name}” is larger than ${MAX_MB} MB.`;
  return null;
}

/** A screenshot picked in the browser, with an object URL for its preview. */
export interface PickedShot {
  file: File;
  preview: string;
}

/** Frees the previews' object URLs. */
export function releaseShots(shots: readonly PickedShot[]) {
  for (const shot of shots) URL.revokeObjectURL(shot.preview);
}
