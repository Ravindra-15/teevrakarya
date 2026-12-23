import { z } from 'zod';
import { shortenText } from './intake';

/**
 * The project assistant (Phase 6): questions answered from the project's own data, and daily
 * reports. Every answer is built only from what the person asking may see, and the model's
 * reply is validated: it may only cite requests it was actually given.
 */

export const ANSWER_KINDS = ['question', 'priorities', 'progress'] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

export const ANSWER_STATUSES = ['queued', 'thinking', 'ready', 'failed'] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

/** ai: written by the AI provider; search: closest matches (AI off); template: a fixed layout. */
export const ANSWER_SOURCES = ['ai', 'search', 'template'] as const;
export type AnswerSource = (typeof ANSWER_SOURCES)[number];

export const REPORT_KINDS = ['priorities', 'progress'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

export const REPORT_TITLES: Record<ReportKind, string> = {
  priorities: 'Today’s priorities',
  progress: 'Today’s progress',
};

export const MAX_QUESTION = 500;
export const MAX_ANSWER = 1_500;
export const MAX_REPORT_LINES = 14;

export const askQuestionSchema = z.object({
  question: z
    .string({ error: 'Type a question' })
    .trim()
    .min(3, { error: 'Type a question' })
    .max(MAX_QUESTION, { error: `Keep questions under ${MAX_QUESTION} characters` }),
});
export type AskQuestionInput = z.infer<typeof askQuestionSchema>;

export const reportRequestSchema = z.object({ kind: z.enum(REPORT_KINDS) });
export type ReportRequestInput = z.infer<typeof reportRequestSchema>;

export interface AnswerSourceRef {
  key: string;
  title: string;
}

export interface AssistantAnswerDto {
  id: string;
  kind: AnswerKind;
  /** The question asked, or the report's title. */
  question: string;
  status: AnswerStatus;
  answer: string | null;
  /** Requests the answer was built from (all of them visible to the person asking). */
  sources: AnswerSourceRef[];
  source: AnswerSource | null;
  provider: string | null;
  createdAt: string;
  readyAt: string | null;
}

const KEY = /^[A-Z]{2,5}-\d{1,7}$/;
const collapseSpaces = (text: string) =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

function parseJson(reply: string): unknown {
  const unfenced = reply
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced) as unknown;
  } catch {
    const start = unfenced.indexOf('{');
    const end = unfenced.lastIndexOf('}');
    if (start === -1 || end <= start) return undefined;
    try {
      return JSON.parse(unfenced.slice(start, end + 1)) as unknown;
    } catch {
      return undefined;
    }
  }
}

const answerReplySchema = z.object({
  answer: z.string().transform((value) => shortenText(collapseSpaces(value), MAX_ANSWER)),
  keys: z.unknown().optional(),
});

/**
 * Validates the model's answer. Cited keys are kept only if they were in the data it was given,
 * so it can never point someone at a request they may not see. null means "unusable".
 */
export function parseAssistantReply(
  reply: string,
  allowedKeys: ReadonlySet<string>,
): { answer: string; keys: string[] } | null {
  const parsed = answerReplySchema.safeParse(parseJson(reply));
  if (!parsed.success || parsed.data.answer.length === 0) return null;
  const listed = Array.isArray(parsed.data.keys)
    ? parsed.data.keys.filter((key): key is string => typeof key === 'string')
    : [];
  const mentioned = parsed.data.answer.match(/\b[A-Z]{2,5}-\d{1,7}\b/g) ?? [];
  const keys = [...new Set([...listed, ...mentioned])].filter(
    (key) => KEY.test(key) && allowedKeys.has(key),
  );
  return { answer: parsed.data.answer, keys };
}

const reportReplySchema = z.object({ lines: z.array(z.unknown()).min(1).max(40) });

/** Validates AI-written report lines: short, at most 14, no keys that were not in the facts. */
export function parseReportReply(reply: string, allowedKeys: ReadonlySet<string>): string[] | null {
  const parsed = reportReplySchema.safeParse(parseJson(reply));
  if (!parsed.success) return null;
  const lines = parsed.data.lines
    .filter((line): line is string => typeof line === 'string')
    .map((line) =>
      shortenText(
        line
          .replace(/\s+/g, ' ')
          .replace(/^[•*\-–]\s*/, '')
          .trim(),
        200,
      ),
    )
    .filter((line) => line.length > 0)
    .slice(0, MAX_REPORT_LINES);
  if (lines.length === 0) return null;
  const unknownKey = lines
    .flatMap((line) => line.match(/\b[A-Z]{2,5}-\d{1,7}\b/g) ?? [])
    .some((key) => !allowedKeys.has(key));
  return unknownKey ? null : lines;
}

/** A WhatsApp share link (wa.me opens WhatsApp with the text ready to send; free, no API key). */
export function whatsappShareUrl(text: string): string {
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
