import { z } from 'zod';
import type { PersonRef } from './dto';
import { formatDateOnly } from './format';
import type { RequestStatus, RequestType } from './requests';
import { dateOnlySchema } from './schemas/requests';
import { objectIdSchema } from './schemas/common';

// ---------------------------------------------------------------------------------------------
// Comment screenshots (Phase 7): attached to your own comment, checked before others see them.
// ---------------------------------------------------------------------------------------------

export const MAX_COMMENT_ATTACHMENTS = 3;
/** Screenshots can be added to a comment for this long after it was written. */
export const ATTACH_WINDOW_MINUTES = 60;

/** checking: only the uploader and project managers see it until the invoice check is done. */
export const ATTACHMENT_STATUSES = ['checking', 'ready', 'held'] as const;
export type AttachmentStatus = (typeof ATTACHMENT_STATUSES)[number];

export interface AttachmentDto {
  id: string;
  name: string;
  width: number;
  height: number;
  status: AttachmentStatus;
  /** Signed, short-lived link; null while this viewer may not open the file. */
  url: string | null;
}

// ---------------------------------------------------------------------------------------------
// Progress portal
// ---------------------------------------------------------------------------------------------

export interface ProgressCounts {
  total: number;
  /** Waiting for confirmation or approval. */
  requested: number;
  /** Approved, in progress or in review. */
  working: number;
  done: number;
  accepted: number;
}

export interface MeetingProgressDto extends ProgressCounts {
  /** null for requests that belong to no meeting. */
  id: string | null;
  title: string;
  /** YYYY-MM-DD, or null for the "no meeting" group. */
  date: string | null;
}

export interface PortalRequestRef {
  key: string;
  title: string;
  status: RequestStatus;
  dueDate: string | null;
}

export interface ProjectProgressDto {
  overall: ProgressCounts;
  meetings: MeetingProgressDto[];
  /** What waits for this person, shaped by role. */
  attention: { title: string; description: string; requests: PortalRequestRef[] }[];
  /** Project managers and the client owner only. */
  commercial?: {
    paidChanges: number;
    estimatedHours: number;
    estimatedInr: number;
  };
  latestRelease: { id: string; title: string; publishedAt: string } | null;
}

// ---------------------------------------------------------------------------------------------
// Release notes
// ---------------------------------------------------------------------------------------------

export const RELEASE_NOTE_STATUSES = ['draft', 'published'] as const;
export type ReleaseNoteStatus = (typeof RELEASE_NOTE_STATUSES)[number];
export const MAX_RELEASE_ITEMS = 60;
export const MAX_RELEASE_RANGE_DAYS = 92;

const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / 86_400_000;

export const createReleaseNoteSchema = z
  .object({ from: dateOnlySchema, to: dateOnlySchema })
  .refine((value) => value.from <= value.to, {
    error: 'The start date must be on or before the end date',
    path: ['to'],
  })
  .refine((value) => dayNumber(value.to) - dayNumber(value.from) < MAX_RELEASE_RANGE_DAYS, {
    error: `Choose up to ${MAX_RELEASE_RANGE_DAYS} days`,
    path: ['to'],
  });
export type CreateReleaseNoteInput = z.infer<typeof createReleaseNoteSchema>;

export const releaseLineSchema = z
  .string({ error: 'Write a line' })
  .trim()
  .min(3, { error: 'Write at least 3 characters' })
  .max(200, { error: 'Keep each line under 200 characters' });

export const releaseTitleSchema = z
  .string({ error: 'Give it a title' })
  .trim()
  .min(3, { error: 'Write at least 3 characters' })
  .max(120, { error: 'Keep the title under 120 characters' });

export const releaseIntroSchema = z
  .string()
  .trim()
  .max(1_000, { error: 'Keep the intro under 1,000 characters' });

export const updateReleaseNoteSchema = z.object({
  version: z.number().int().min(0),
  title: releaseTitleSchema.optional(),
  intro: releaseIntroSchema.optional(),
  /** The lines to keep, in order. Requests can be removed but never added from outside the draft. */
  items: z
    .array(z.object({ key: z.string().max(20), line: releaseLineSchema }))
    .max(MAX_RELEASE_ITEMS)
    .optional(),
});
export type UpdateReleaseNoteInput = z.infer<typeof updateReleaseNoteSchema>;

export const releaseNoteVersionSchema = z.object({ version: z.number().int().min(0) });

export interface ReleaseNoteItemDto {
  key: string;
  type: RequestType;
  line: string;
}

export interface ReleaseNoteDto {
  id: string;
  title: string;
  intro: string;
  from: string;
  to: string;
  status: ReleaseNoteStatus;
  items: ReleaseNoteItemDto[];
  /** template: built from request titles; ai: wording polished by AI (facts unchanged). */
  source: 'template' | 'ai';
  polishing: boolean;
  polishError: string | null;
  createdBy: PersonRef | null;
  publishedAt: string | null;
  version: number;
  updatedAt: string;
  canEdit: boolean;
}

export const RELEASE_TYPE_LABELS: Record<RequestType, string> = {
  feature: 'New',
  change: 'Improved',
  bug: 'Fixed',
};

export function defaultReleaseTitle(from: string, to: string): string {
  return from === to
    ? `What's new · ${formatDateOnly(from)}`
    : `What's new · ${formatDateOnly(from)} – ${formatDateOnly(to)}`;
}

/** WhatsApp-ready text: *bold* headings, one bullet per change, grouped as New / Improved / Fixed. */
export function releaseNoteText(note: Pick<ReleaseNoteDto, 'title' | 'intro' | 'items'>): string {
  const lines = [`*${note.title}*`];
  if (note.intro.trim()) lines.push('', note.intro.trim());
  for (const type of ['feature', 'change', 'bug'] as const) {
    const items = note.items.filter((item) => item.type === type);
    if (items.length === 0) continue;
    lines.push('', `*${RELEASE_TYPE_LABELS[type]}*`, ...items.map((item) => `• ${item.line}`));
  }
  return lines.join('\n');
}

const KEY_IN_TEXT = /\b[A-Z][A-Z0-9]{0,9}-\d{1,7}\b/g;

const releaseReplySchema = z.object({
  intro: z.string().max(1_000).optional().default(''),
  items: z.array(z.object({ key: z.string(), line: z.string() })).max(MAX_RELEASE_ITEMS),
});

/**
 * AI wording for release notes is accepted only when it keeps to the facts: exactly the same
 * requests, one line each, no other request keys, sensible lengths. Anything else is rejected.
 */
export function parseReleaseReply(
  reply: string,
  keys: readonly string[],
): { intro: string; lines: Map<string, string> } | null {
  let raw: unknown;
  try {
    const trimmed = reply.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const parsed = releaseReplySchema.safeParse(raw);
  if (!parsed.success) return null;
  const expected = new Set(keys);
  const lines = new Map<string, string>();
  for (const item of parsed.data.items) {
    const line = item.line.replace(/\s+/g, ' ').trim();
    if (!expected.has(item.key) || lines.has(item.key)) return null;
    if (line.length < 3 || line.length > 200) return null;
    if ((line.match(KEY_IN_TEXT) ?? []).length) return null;
    lines.set(item.key, line);
  }
  if (lines.size !== expected.size) return null;
  const intro = parsed.data.intro.replace(/[ \t]+/g, ' ').trim();
  if ((intro.match(KEY_IN_TEXT) ?? []).length) return null;
  return { intro, lines };
}

// ---------------------------------------------------------------------------------------------
// 3D feature map
// ---------------------------------------------------------------------------------------------

export const MAP_NODE_KINDS = ['request', 'repo', 'commit', 'file'] as const;
export type MapNodeKind = (typeof MAP_NODE_KINDS)[number];

export interface MapNode {
  id: string;
  kind: MapNodeKind;
  label: string;
  /** Requests: their key and status. */
  key?: string;
  status?: RequestStatus;
  /** Commits and files: the repository they belong to (for colour). */
  repoId?: string;
}

export interface MapLink {
  source: string;
  target: string;
}

export interface FeatureMapDto {
  nodes: MapNode[];
  links: MapLink[];
  /** Clients get requests and repositories only: never commits or files. */
  detail: 'code' | 'summary';
  /** Some nodes were left out to keep the map readable. */
  truncated: boolean;
}

export const mapQuerySchema = z.object({ repositoryId: objectIdSchema.optional() });
