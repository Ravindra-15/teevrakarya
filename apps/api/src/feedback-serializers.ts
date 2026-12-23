import {
  DRAFT_STATUSES,
  can,
  canConvertDrafts,
  canDeleteFeedback,
  canSeeHeldUploads,
  shortenText,
  type DraftStatus,
  type FeedbackDto,
  type FeedbackSummaryDto,
  type PersonRef,
  type ProjectRole,
} from '@teevrakarya/shared';
import type { FileLinkScope } from './intake/signed-urls';
import type { FeedbackDoc, UploadDoc } from './models/feedback.model';

export interface FeedbackViewer {
  userId: string;
  role: ProjectRole;
}

export interface FeedbackLookups {
  people: Map<string, PersonRef>;
  meetings: Map<string, { id: string; title: string; date: string }>;
  /** Uploads that are not deleted, by feedback id, oldest first. */
  uploads: Map<string, UploadDoc[]>;
}

export type SignFileUrl = (uploadId: string, scope: FileLinkScope) => string;

/** Held-back screenshots (possible invoices or bank documents) are for project managers only. */
function visibleUploads(uploads: UploadDoc[], viewer: FeedbackViewer) {
  const seesHeld = canSeeHeldUploads(viewer.role);
  const visible = uploads.filter((upload) => seesHeld || !upload.flaggedSensitive);
  return { visible, heldBack: uploads.length - visible.length, seesHeld };
}

export function toFeedbackSummaryDto(
  feedback: FeedbackDoc,
  viewer: FeedbackViewer,
  lookups: FeedbackLookups,
): FeedbackSummaryDto {
  const { visible } = visibleUploads(lookups.uploads.get(feedback.id) ?? [], viewer);
  const draftCounts = Object.fromEntries(DRAFT_STATUSES.map((status) => [status, 0])) as Record<
    DraftStatus,
    number
  >;
  for (const draft of feedback.drafts) draftCounts[draft.status] += 1;
  return {
    id: feedback.id,
    projectId: feedback.projectId.toString(),
    author: lookups.people.get(feedback.authorId.toString()) ?? null,
    authorRole: feedback.authorRole,
    meeting: feedback.meetingId
      ? (lookups.meetings.get(feedback.meetingId.toString()) ?? null)
      : null,
    status: feedback.status,
    excerpt: shortenText(feedback.notes.replace(/\s+/g, ' ').trim(), 160),
    uploadCount: visible.length,
    draftCounts,
    createdAt: feedback.createdAt.toISOString(),
    processedAt: feedback.processedAt?.toISOString() ?? null,
  };
}

/** The full batch as this viewer may see it. Screenshot text (OCR) never leaves the server. */
export function toFeedbackDto(
  feedback: FeedbackDoc,
  viewer: FeedbackViewer,
  lookups: FeedbackLookups,
  signUrl: SignFileUrl,
): FeedbackDto {
  const isAuthor = feedback.authorId.toString() === viewer.userId;
  const { visible, heldBack, seesHeld } = visibleUploads(
    lookups.uploads.get(feedback.id) ?? [],
    viewer,
  );
  const scope: FileLinkScope = seesHeld ? 'held' : 'all';
  return {
    ...toFeedbackSummaryDto(feedback, viewer, lookups),
    notes: feedback.notes,
    redactions: feedback.redactions,
    source: feedback.source,
    fallbackReason: feedback.fallbackReason,
    aiProvider: feedback.aiProvider,
    uploads: visible.map((upload) => ({
      id: upload.id,
      name: upload.name,
      width: upload.width,
      height: upload.height,
      bytes: upload.bytes,
      url: signUrl(upload.id, scope),
      ocrStatus: upload.ocrStatus,
      held: upload.flaggedSensitive,
      heldReasons: upload.flaggedSensitive ? [...upload.sensitiveReasons] : [],
    })),
    heldBackCount: heldBack,
    drafts: feedback.drafts.map((draft) => ({
      id: draft._id.toString(),
      title: draft.title,
      description: draft.description,
      type: draft.type,
      priority: draft.priority,
      doneWhen: [...draft.doneWhen],
      status: draft.status,
      requestKey: draft.requestKey,
      duplicateOf: draft.duplicateOf
        ? { key: draft.duplicateOf.key, title: draft.duplicateOf.title }
        : null,
    })),
    can: {
      convert: feedback.status === 'ready' && canConvertDrafts({ role: viewer.role, isAuthor }),
      setPriority: can(viewer.role, 'request.setPriority'),
      delete: canDeleteFeedback({ role: viewer.role, isAuthor }),
      moderate: can(viewer.role, 'feedback.moderate'),
    },
  };
}
