import { z } from 'zod';
import { can } from './permissions';
import {
  REQUEST_PRIORITIES,
  REQUEST_TYPES,
  type RequestPriority,
  type RequestType,
} from './requests';
import { isClientRole, type ProjectRole } from './roles';
import { redactFinancialDetails } from './sensitive';

/**
 * Feedback intake (Phase 4): people paste notes, speak them or attach screenshots; a background
 * job reads the screenshots (OCR) and splits everything into draft requests (AI, or a simple
 * line splitter when AI is off or fails). The author checks each draft before it becomes a request.
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MAX_UPLOADS_PER_FEEDBACK = 6;
/** Screenshots only. The server checks the file's real bytes, not just its name or label. */
export const ALLOWED_UPLOAD_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const MAX_FEEDBACK_NOTES = 20_000;
export const MAX_DRAFTS = 20;
export const MAX_DONE_WHEN = 8;
export const MAX_DONE_WHEN_ITEM = 200;

/** cancelled: the author lost access before it was processed; failed: an unexpected error. */
export const FEEDBACK_STATUSES = ['queued', 'processing', 'ready', 'failed', 'cancelled'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const DRAFT_STATUSES = ['pending', 'created', 'discarded'] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

/** How the drafts were made: by the AI provider, or by splitting the notes line by line. */
export const DRAFT_SOURCES = ['ai', 'plain'] as const;
export type DraftSource = (typeof DRAFT_SOURCES)[number];

export const FALLBACK_REASONS = ['ai_disabled', 'ai_unavailable', 'ai_invalid_output'] as const;
export type FallbackReason = (typeof FALLBACK_REASONS)[number];

export const OCR_STATUSES = ['pending', 'done', 'skipped', 'failed'] as const;
export type OcrStatus = (typeof OCR_STATUSES)[number];

export const AI_PROVIDERS = ['none', 'ollama', 'groq', 'gemini'] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];
export const AI_PROVIDER_LABELS: Record<AiProviderName, string> = {
  none: 'No AI',
  ollama: 'Ollama',
  groq: 'Groq',
  gemini: 'Gemini',
};

// ---------------------------------------------------------------------------------------------
// Who sees and does what (the API enforces these; the UI only mirrors them)
// ---------------------------------------------------------------------------------------------

/**
 * The author always sees their own feedback. Project managers see everyone's. The client owner
 * sees feedback from the client side, because they confirm client members' requests anyway.
 */
export function canViewFeedback(input: {
  role: ProjectRole;
  isAuthor: boolean;
  authorRole: ProjectRole;
}): boolean {
  if (input.isAuthor || can(input.role, 'feedback.viewAll')) return true;
  return can(input.role, 'feedback.viewClient') && isClientRole(input.authorRole);
}

/** Screenshots that look like invoices or bank documents are shown to project managers only. */
export function canSeeHeldUploads(role: ProjectRole): boolean {
  return can(role, 'feedback.viewAll');
}

/** Deleting feedback or a screenshot: its author, or a project manager. */
export function canDeleteFeedback(input: { role: ProjectRole; isAuthor: boolean }): boolean {
  return input.isAuthor || can(input.role, 'feedback.moderate');
}

/** Only the author turns their drafts into requests (the normal request rules then apply). */
export function canConvertDrafts(input: { role: ProjectRole; isAuthor: boolean }): boolean {
  return input.isAuthor && can(input.role, 'feedback.submit');
}

// ---------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------

const collapse = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Shortens text at a word boundary, adding an ellipsis. */
export function shortenText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

function cleanMultiline(text: string, max: number): string {
  const cleaned = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return shortenText(cleaned, max);
}

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** One draft request, before the author checks it. */
export interface DraftFields {
  title: string;
  description: string;
  type: RequestType;
  /** A suggestion: only the project manager sets a request's real priority. */
  priority: RequestPriority;
  doneWhen: string[];
}

const BUG_WORDS =
  /\b(bugs?|broken|crash(es|ed|ing)?|errors?|fail(s|ed|ing)?|not working|doesn'?t work|does not work|isn'?t working|wrong|glitch(es)?|freez(e|es|ing)|stuck|blank|404|500|exception|can'?t|cannot|unable|overlap(s|ping)?|misaligned)\b/i;
const FEATURE_WORDS =
  /\b(add|new|feature|introduce|support for|integrat(e|ion)|option to|ability to|would like|we need|want a|implement|allow (users|us|me) to)\b/i;
const URGENT_WORDS =
  /\b(urgent(ly)?|asap|immediately|critical|blocker|blocking|showstopper|right away|top priority)\b/i;
const HIGH_WORDS =
  /\b(important|high priority|soon|before (the )?(launch|release|demo|go-?live))\b/i;
const LOW_WORDS =
  /\b(minor|nice to have|low priority|later|someday|cosmetic|when (you )?(have|get) time|not urgent)\b/i;

/** A rough guess from keywords; the author can change it before creating the request. */
export function guessRequestType(text: string): RequestType {
  if (BUG_WORDS.test(text)) return 'bug';
  if (FEATURE_WORDS.test(text)) return 'feature';
  return 'change';
}

export function guessPriority(text: string): RequestPriority {
  if (URGENT_WORDS.test(text)) return 'urgent';
  if (LOW_WORDS.test(text)) return 'low';
  if (HIGH_WORDS.test(text)) return 'high';
  return 'medium';
}

const BULLET = /^\s*(?:[-*•–·▪◦]|\d{1,2}[.)]|[a-z][.)]|\(\d{1,2}\)|\[[ xX]?\])\s+(.+)$/;
const HEADING_MAX = 40;
/** Greetings and sign-offs are not requests. */
const SMALL_TALK = /^(hi|hello|hey|dear|thanks|thank you|thx|regards|best|cheers|warm regards)\b/i;

interface NoteItem {
  text: string;
  heading: string | null;
}

/** Splits notes into items: one per bullet or numbered line, otherwise one per paragraph. */
function itemsFromNotes(notes: string): NoteItem[] {
  const normalised = notes.replace(/\r\n?/g, '\n');
  const lines = normalised.split('\n');
  const items: NoteItem[] = [];
  const keep = (text: string) => collapse(text).length >= 3 && !SMALL_TALK.test(collapse(text));

  if (!lines.some((line) => BULLET.test(line))) {
    for (const paragraph of normalised.split(/\n\s*\n/)) {
      if (keep(paragraph)) items.push({ text: paragraph.trim(), heading: null });
    }
    return items;
  }

  const nextNonEmpty = (from: number) => lines.slice(from + 1).find((line) => line.trim() !== '');
  let heading: string | null = null;
  let current: string[] | null = null;
  const flush = () => {
    if (current && keep(current.join(' '))) items.push({ text: current.join('\n'), heading });
    current = null;
  };

  lines.forEach((line, index) => {
    const bullet = BULLET.exec(line);
    const trimmed = line.trim();
    if (bullet?.[1]) {
      flush();
      current = [bullet[1].trim()];
      return;
    }
    if (!trimmed) {
      flush();
      return;
    }
    if (current) {
      current.push(trimmed);
      return;
    }
    // A short line introducing a list ("Homepage:" or "Checkout") is a heading for its items.
    const next = nextNonEmpty(index);
    const introducesList =
      trimmed.endsWith(':') ||
      (trimmed.length <= HEADING_MAX &&
        !/[.!?,;]$/.test(trimmed) &&
        next !== undefined &&
        BULLET.test(next));
    if (introducesList) {
      heading = trimmed.replace(/[:\s]+$/, '') || null;
      return;
    }
    if (keep(trimmed)) {
      items.push({ text: trimmed, heading: null });
      heading = null;
    }
  });
  flush();
  return items;
}

function draftFromText(text: string, heading: string | null): DraftFields {
  const flat = collapse(text);
  const firstSentence = /^(.+?[.!?])(\s|$)/.exec(flat)?.[1] ?? flat;
  let title = capitalise(firstSentence.replace(/[.!?]+$/, '').trim());
  // Short section names ("Checkout") add context; a preamble ("From the 19 Dec demo") does not.
  if (heading && heading.length <= 30 && heading.split(/\s+/).length <= 3) {
    title = `${heading}: ${title}`;
  }
  title = shortenText(title, 120);
  const description = collapse(firstSentence) === flat ? '' : cleanMultiline(text, 2_000);
  return {
    title,
    description,
    type: guessRequestType(flat),
    priority: guessPriority(flat),
    doneWhen: [],
  };
}

/**
 * The "plain draft" used when AI is off, unavailable or returns something invalid:
 * each bullet or paragraph of the notes becomes a draft. With no notes, each screenshot
 * becomes a draft (with its text attached when it could be read).
 */
export function plainDrafts(input: { notes: string; screenshots: string[] }): DraftFields[] {
  const drafts = itemsFromNotes(input.notes).map((item) => draftFromText(item.text, item.heading));
  if (drafts.length === 0) {
    input.screenshots.forEach((text, index) => {
      const readable = collapse(text).length >= 3;
      drafts.push({
        title: `Feedback from screenshot ${index + 1}`,
        description: readable
          ? cleanMultiline(`Text found in the screenshot:\n\n${text}`, 2_000)
          : 'Describe what needs to change in this screenshot.',
        type: readable ? guessRequestType(text) : 'change',
        priority: 'medium',
        doneWhen: [],
      });
    });
  }
  return drafts.slice(0, MAX_DRAFTS);
}

// ---------------------------------------------------------------------------------------------
// Duplicate check by shared title words (the worker also compares meaning with embeddings)
// ---------------------------------------------------------------------------------------------

const STOPWORDS = new Set(
  (
    'a an and are as at be but by can could do does for from has have i if in into is it its me my ' +
    'no not of on or our please should so that the their them then there these this to too us was ' +
    'we were what when where which while will with would you your fix make change update add need ' +
    'needs want also just very some any all get'
  ).split(' '),
);

function stem(word: string): string {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function wordsOf(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOPWORDS.has(word))
      .map(stem),
  );
}

/** 0 to 1: how much two titles share (Dice coefficient over meaningful words). */
export function titleSimilarity(a: string, b: string): number {
  const left = wordsOf(a);
  const right = wordsOf(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  if (shared < Math.min(2, left.size, right.size)) return 0;
  return (2 * shared) / (left.size + right.size);
}

export const DUPLICATE_THRESHOLD = 0.6;

/** The most similar existing request above the threshold, if any. */
export function findLikelyDuplicate<T extends { title: string }>(
  title: string,
  candidates: readonly T[],
  threshold = DUPLICATE_THRESHOLD,
): T | null {
  let best: { item: T; score: number } | null = null;
  for (const item of candidates) {
    const score = titleSimilarity(title, item.title);
    if (score >= threshold && (!best || score > best.score)) best = { item, score };
  }
  return best?.item ?? null;
}

// ---------------------------------------------------------------------------------------------
// AI output: never trusted. Parsed, validated with Zod, cleaned and capped.
// ---------------------------------------------------------------------------------------------

const TYPE_SYNONYMS: Record<string, RequestType> = {
  defect: 'bug',
  issue: 'bug',
  fix: 'bug',
  enhancement: 'change',
  improvement: 'change',
  update: 'change',
  'new feature': 'feature',
  story: 'feature',
};
const PRIORITY_SYNONYMS: Record<string, RequestPriority> = {
  critical: 'urgent',
  blocker: 'urgent',
  highest: 'urgent',
  normal: 'medium',
  moderate: 'medium',
  lowest: 'low',
};

function pick<T extends string>(
  value: unknown,
  allowed: readonly T[],
  synonyms: Record<string, T>,
  fallback: T,
): T {
  if (typeof value !== 'string') return fallback;
  const normalised = value.trim().toLowerCase();
  if ((allowed as readonly string[]).includes(normalised)) return normalised as T;
  return synonyms[normalised] ?? fallback;
}

const redact = (text: string) => redactFinancialDetails(text).text;

/**
 * One request as an AI model returns it. Wrong types or priorities fall back to safe defaults.
 * Fields other than the title may be missing (`.optional()` lets the transform supply defaults).
 */
export const aiDraftSchema = z.object({
  title: z
    .string()
    .transform((value) => shortenText(capitalise(collapse(redact(value))), 120))
    .pipe(z.string().min(3)),
  description: z
    .unknown()
    .optional()
    .transform((value) => (typeof value === 'string' ? cleanMultiline(redact(value), 2_000) : '')),
  type: z
    .unknown()
    .optional()
    .transform((value) => pick(value, REQUEST_TYPES, TYPE_SYNONYMS, 'change')),
  priority: z
    .unknown()
    .optional()
    .transform((value) => pick(value, REQUEST_PRIORITIES, PRIORITY_SYNONYMS, 'medium')),
  doneWhen: z
    .unknown()
    .optional()
    .transform((value) =>
      Array.isArray(value)
        ? value
            .filter((item): item is string => typeof item === 'string')
            .map((item) => shortenText(collapse(redact(item)), MAX_DONE_WHEN_ITEM))
            .filter((item) => item.length > 0)
            .slice(0, MAX_DONE_WHEN)
        : [],
    ),
});

/** The whole answer: `{ "requests": [...] }` (a bare array is accepted too). */
export const aiExtractionSchema = z.preprocess(
  (value) => (Array.isArray(value) ? { requests: value } : value),
  z.object({ requests: z.array(z.unknown()).max(50) }),
);

/** Pulls JSON out of a model reply, tolerating ```json fences and text around the object. */
export function extractJson(reply: string): unknown {
  const unfenced = reply
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(unfenced) as unknown;
  } catch {
    const start = unfenced.search(/[[{]/);
    const end = Math.max(unfenced.lastIndexOf('}'), unfenced.lastIndexOf(']'));
    if (start === -1 || end <= start) return undefined;
    try {
      return JSON.parse(unfenced.slice(start, end + 1)) as unknown;
    } catch {
      return undefined;
    }
  }
}

/**
 * Validates a model reply. Returns null when it is not usable (not JSON, wrong shape, or every
 * item invalid), so the caller can retry once and then fall back to plain drafts.
 */
export function parseAiDrafts(reply: string): DraftFields[] | null {
  const parsed = aiExtractionSchema.safeParse(extractJson(reply));
  if (!parsed.success) return null;
  const drafts: DraftFields[] = [];
  for (const item of parsed.data.requests) {
    const draft = aiDraftSchema.safeParse(item);
    if (draft.success) drafts.push(draft.data);
  }
  if (parsed.data.requests.length > 0 && drafts.length === 0) return null;
  return drafts.slice(0, MAX_DRAFTS);
}
