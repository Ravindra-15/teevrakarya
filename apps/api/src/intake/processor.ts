import {
  can,
  detectFinancialDocument,
  findLikelyDuplicate,
  isClientRole,
  isTeamRole,
  redactFinancialDetails,
  shortenText,
  type AiAdapter,
  type DraftFields,
  type FeedbackStatus,
  type ProjectRole,
} from '@teevrakarya/shared';
import type { Types } from 'mongoose';
import type { Logger } from 'pino';
import { requestEmbeddingText, type Embedder } from '../assistant/embedder';
import type { VectorSearch } from '../assistant/vector-search';
import {
  Feedback,
  Upload,
  type FeedbackDoc,
  type IUpload,
  type UploadDoc,
} from '../models/feedback.model';
import { Meeting, WorkRequest } from '../models/request.model';
import type { Audience, Realtime } from '../realtime/types';
import { getProjectAccess, type ProjectAccess } from '../services/access';
import { recordAudit } from '../services/audit';
import { notifyInApp, projectRoleHolders } from '../services/notifications';
import { SYSTEM_META } from '../services/types';
import { AiUnavailableError } from './ai-providers';
import { extractDrafts } from './extract';
import { toOcrImage } from './images';
import type { FileStore } from './storage';

/** Reads text from an image (Tesseract.js in the worker; a fake in tests). */
export interface TextReader {
  read(png: Buffer): Promise<string>;
}

export interface IntakeProcessorDeps {
  store: FileStore;
  /** null when OCR is turned off. */
  reader: TextReader | null;
  /** null when AI is turned off. */
  ai: AiAdapter | null;
  realtime: Realtime;
  logger: Logger;
  /** Also finds duplicates by meaning (embeddings); left out or null when embeddings are off. */
  similarity?: { embedder: Embedder; vectors: VectorSearch } | null;
}

interface DuplicateRef {
  requestId: Types.ObjectId;
  key: string;
  title: string;
}

export interface ProcessMeta {
  attempt: number;
  maxAttempts: number;
}

const OCR_TEXT_LIMIT = 5_000;

/**
 * Feedback from clients may be seen by the client owner, so its live events go to everyone in
 * the project; feedback from the team never reaches the client room.
 */
export function feedbackAudience(authorRole: ProjectRole): Audience {
  return isClientRole(authorRole) ? 'all' : 'team';
}

export const feedbackPath = (projectId: string, feedbackId: string) =>
  `/app/projects/${projectId}/feedback/${feedbackId}`;

/**
 * The `feedback.process` job: read screenshots (OCR), hold back anything that looks like an
 * invoice or bank document, split the rest into drafts, flag likely duplicates, and tell the
 * author. Safe to run again: finished steps are skipped.
 */
export function createIntakeProcessor(deps: IntakeProcessorDeps) {
  const { realtime, logger } = deps;

  function publish(feedback: FeedbackDoc) {
    realtime.toProject(
      feedback.projectId.toString(),
      feedbackAudience(feedback.authorRole),
      'feedback.changed',
      { projectId: feedback.projectId.toString(), feedbackId: feedback.id },
    );
  }

  async function finish(feedback: FeedbackDoc, status: FeedbackStatus) {
    const updated = await Feedback.findOneAndUpdate(
      { _id: feedback._id, status: { $in: ['queued', 'processing'] } },
      { $set: { status, processedAt: new Date() } },
      { returnDocument: 'after' },
    );
    if (updated) publish(updated);
  }

  /** OCR for each screenshot not read yet. Returns the ones held back as financial documents. */
  async function readScreenshots(uploads: UploadDoc[]): Promise<UploadDoc[]> {
    const held: UploadDoc[] = [];
    for (const upload of uploads) {
      if (upload.ocrStatus !== 'pending') continue;
      const set: Partial<IUpload> = {};
      if (!deps.reader) {
        set.ocrStatus = 'skipped';
      } else {
        try {
          const bytes = await deps.store.get(upload.storageKey);
          if (!bytes) {
            set.ocrStatus = 'failed';
          } else {
            const text = (await deps.reader.read(await toOcrImage(bytes))).trim();
            const check = detectFinancialDocument(text);
            set.ocrStatus = 'done';
            if (check.flagged) {
              // Financial documents never reach the AI provider, and their text is not kept.
              Object.assign(set, {
                flaggedSensitive: true,
                sensitiveReasons: check.reasons,
                ocrText: null,
              });
            } else {
              set.ocrText = shortenText(redactFinancialDetails(text).text, OCR_TEXT_LIMIT) || null;
            }
          }
        } catch (error) {
          logger.warn({ err: error, uploadId: upload.id }, 'Could not read a screenshot');
          set.ocrStatus = 'failed';
        }
      }
      // Skips files deleted while they were being read.
      const saved = await Upload.findOneAndUpdate(
        { _id: upload._id, deletedAt: null },
        { $set: set },
        { returnDocument: 'after' },
      );
      if (saved) {
        upload.set(set);
        if (saved.flaggedSensitive) held.push(saved);
      }
    }
    return held;
  }

  async function reportHeld(access: ProjectAccess, feedback: FeedbackDoc, held: UploadDoc[]) {
    for (const upload of held) {
      await recordAudit({
        actorId: null,
        action: 'upload.flagged',
        targetType: 'upload',
        targetId: upload._id,
        targetLabel: upload.name,
        projectId: feedback.projectId,
        workspaceId: feedback.workspaceId,
        teamOnly: true,
        after: { reasons: upload.sensitiveReasons },
        meta: SYSTEM_META,
      });
    }
    const managers = (await projectRoleHolders(access.project, ['project_manager'])).filter(
      (id) => id !== feedback.authorId.toString(),
    );
    await notifyInApp(realtime, {
      project: access.project,
      userIds: managers,
      type: 'feedback.held_upload',
      title:
        held.length === 1
          ? 'A screenshot was held back for you to check'
          : `${held.length} screenshots were held back for you to check`,
      body: 'It looks like an invoice or bank document. Teevrakarya does not keep financial documents: review it, then delete or release it.',
      url: feedbackPath(access.project.id, feedback.id),
    });
  }

  /**
   * Likely duplicates, only among requests the author can see: a title with the same words, or
   * (with embeddings on) a request that means the same. Only a hint: the author decides.
   */
  async function findDuplicates(
    drafts: DraftFields[],
    feedback: FeedbackDoc,
    access: ProjectAccess,
  ): Promise<Array<DuplicateRef | null>> {
    const visible = {
      projectId: feedback.projectId,
      archivedAt: null,
      ...(isTeamRole(access.role) ? {} : { internal: false }),
    };
    const existing = await WorkRequest.find(visible)
      .select('key title')
      .sort({ number: -1 })
      .limit(500);
    const found = drafts.map((draft): DuplicateRef | null => {
      const match = findLikelyDuplicate(draft.title, existing);
      return match ? { requestId: match._id, key: match.key, title: match.title } : null;
    });

    const similarity = deps.similarity;
    const unmatched = drafts.flatMap((draft, index) => (found[index] ? [] : [{ draft, index }]));
    if (!similarity || unmatched.length === 0) return found;
    try {
      const { embedder, vectors } = similarity;
      const embedded = await embedder.embed(
        unmatched.map(({ draft }) => requestEmbeddingText(draft)),
      );
      for (const [position, { index }] of unmatched.entries()) {
        const vector = embedded[position];
        if (!vector) continue;
        const [best] = await vectors.nearestRequests({
          projectId: feedback.projectId,
          vector,
          model: embedder.model,
          limit: 1,
          includeInternal: isTeamRole(access.role),
        });
        if (!best || best.score < embedder.duplicateThreshold) continue;
        const request = await WorkRequest.findOne({ ...visible, _id: best.id }).select('key title');
        if (request)
          found[index] = { requestId: request._id, key: request.key, title: request.title };
      }
    } catch (error) {
      // Matching by meaning is a bonus: the word matches above still stand.
      logger.warn({ err: error, feedbackId: feedback.id }, 'Could not compare drafts by meaning');
    }
    return found;
  }

  return async function processFeedback(feedbackId: string, meta: ProcessMeta): Promise<void> {
    const feedback = await Feedback.findById(feedbackId);
    if (!feedback || !['queued', 'processing'].includes(feedback.status)) return;
    const isLastAttempt = meta.attempt >= meta.maxAttempts;

    // Jobs follow the same rules as the API: the author must still be allowed to send feedback.
    const access = await getProjectAccess(
      feedback.authorId.toString(),
      feedback.projectId.toString(),
    ).catch(() => null);
    if (!access || !can(access.role, 'feedback.submit')) {
      await finish(feedback, 'cancelled');
      return;
    }
    if (feedback.status === 'queued') {
      await Feedback.updateOne(
        { _id: feedback._id, status: 'queued' },
        { $set: { status: 'processing' } },
      );
      feedback.status = 'processing';
      publish(feedback);
    }

    try {
      const uploads = await Upload.find({ feedbackId: feedback._id, deletedAt: null }).sort({
        createdAt: 1,
        _id: 1,
      });
      const held = await readScreenshots(uploads);
      if (held.length) await reportHeld(access, feedback, held);

      const shareable = uploads.filter((upload) => !upload.flaggedSensitive);
      const meeting = feedback.meetingId ? await Meeting.findById(feedback.meetingId) : null;
      const result = await extractDrafts(
        {
          projectName: access.project.name,
          meeting: meeting ? { title: meeting.title, date: meeting.date } : null,
          notes: feedback.notes,
          screenshots: shareable.map((upload) => upload.ocrText ?? ''),
        },
        { ai: deps.ai, isLastAttempt, logger },
      );

      const duplicates = await findDuplicates(result.drafts, feedback, access);
      const drafts = result.drafts.map((draft, index) => ({
        ...draft,
        status: 'pending' as const,
        requestId: null,
        requestKey: null,
        duplicateOf: duplicates[index] ?? null,
      }));

      const updated = await Feedback.findOneAndUpdate(
        { _id: feedback._id, status: 'processing' },
        {
          $set: {
            drafts,
            status: 'ready',
            source: result.source,
            fallbackReason: result.source === 'plain' ? result.reason : null,
            aiProvider: result.source === 'ai' ? result.provider : null,
            aiModel: result.source === 'ai' ? result.model : null,
            processedAt: new Date(),
          },
        },
        { returnDocument: 'after' },
      );
      if (!updated) return; // Deleted while it was being processed.

      await recordAudit({
        actorId: null,
        action: 'feedback.processed',
        targetType: 'feedback',
        targetId: updated._id,
        targetLabel: 'Feedback',
        projectId: updated.projectId,
        workspaceId: updated.workspaceId,
        teamOnly: !isClientRole(updated.authorRole),
        after: { drafts: drafts.length, source: result.source, held: held.length },
        meta: SYSTEM_META,
      });
      publish(updated);
      const count = drafts.length;
      await notifyInApp(realtime, {
        project: access.project,
        userIds: [updated.authorId.toString()],
        type: 'feedback.ready',
        title: count
          ? `Your feedback is ready: ${count} draft ${count === 1 ? 'request' : 'requests'}`
          : 'Your feedback was read',
        body: count
          ? 'Check each draft, edit it if needed, and create the ones you want.'
          : 'Nothing in it could be turned into a request. You can add one by hand.',
        url: feedbackPath(access.project.id, updated.id),
      });
    } catch (error) {
      // A busy AI provider, or any failure before the last attempt: the queue tries again later.
      if (error instanceof AiUnavailableError || !isLastAttempt) throw error;
      logger.error({ err: error, feedbackId }, 'Feedback processing failed');
      await finish(feedback, 'failed');
    }
  };
}

export type ProcessFeedback = ReturnType<typeof createIntakeProcessor>;
