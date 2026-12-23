import {
  CLIENT_ROLES,
  MAX_UPLOAD_BYTES,
  MAX_UPLOADS_PER_FEEDBACK,
  can,
  canConvertDrafts,
  canDeleteFeedback,
  canViewFeedback,
  isClientRole,
  redactFinancialDetails,
  type CreateFromDraftInput,
  type CreateRequestInput,
  type FeedbackDto,
  type FeedbackSummaryDto,
  type RequestDto,
  type SubmitFeedbackInput,
} from '@teevrakarya/shared';
import { Types, isObjectIdOrHexString, type QueryFilter } from 'mongoose';
import type { Logger } from 'pino';
import type { Env } from '../config/env';
import { withTransaction } from '../db/connect';
import {
  toFeedbackDto,
  toFeedbackSummaryDto,
  type FeedbackLookups,
  type FeedbackViewer,
} from '../feedback-serializers';
import { normalizeImage, sniffImageType, type NormalizedImage } from '../intake/images';
import { feedbackAudience } from '../intake/processor';
import { signFileUrl, verifyFileSignature } from '../intake/signed-urls';
import type { FileStore } from '../intake/storage';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import {
  Feedback,
  Upload,
  type FeedbackDoc,
  type IFeedback,
  type IUpload,
  type UploadDoc,
} from '../models/feedback.model';
import { Meeting, WorkRequest } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import type { JobQueue } from '../queue/types';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import { peopleById, type createRequestService } from './requests';
import type { RequestMeta } from './types';

/** What multer hands over for each file (kept minimal so the service does not depend on it). */
export interface IncomingFile {
  buffer: Buffer;
  originalname: string;
  size: number;
}

const FEEDBACK_NOT_FOUND = 'Feedback not found.';
const ONE_HOUR = 60 * 60 * 1000;

/** File names are shown back to people: no paths, no control characters, a sane length. */
export function cleanFileName(name: string, index: number): string {
  const base = name
    .replace(/^.*[\\/]/, '')
    .replace(/\p{Cc}/gu, '')
    .trim()
    .slice(0, 120);
  return base || `Screenshot ${index + 1}`;
}

type RequestService = ReturnType<typeof createRequestService>;

/**
 * Feedback intake: people send notes and screenshots; a background job turns them into drafts;
 * the author turns drafts into requests. Every rule is checked here, whatever the UI shows.
 */
export function createFeedbackService(deps: {
  env: Env;
  queue: JobQueue;
  store: FileStore;
  realtime: Realtime;
  requests: RequestService;
  logger: Logger;
}) {
  const { env, queue, store, realtime, requests, logger } = deps;
  const signUrl = (uploadId: string, scope: 'all' | 'held') =>
    signFileUrl(uploadId, env.JWT_ACCESS_SECRET, scope);
  const viewerOf = (access: ProjectAccess, user: UserDoc): FeedbackViewer => ({
    userId: user.id,
    role: access.role,
  });

  function publish(feedback: {
    id: string;
    projectId: Types.ObjectId;
    authorRole: IFeedback['authorRole'];
  }) {
    realtime.toProject(
      feedback.projectId.toString(),
      feedbackAudience(feedback.authorRole),
      'feedback.changed',
      { projectId: feedback.projectId.toString(), feedbackId: feedback.id },
    );
  }

  async function lookupsFor(feedbacks: FeedbackDoc[]): Promise<FeedbackLookups> {
    const meetingIds = [
      ...new Set(feedbacks.flatMap((f) => (f.meetingId ? [f.meetingId.toString()] : []))),
    ];
    const [uploads, people, meetings] = await Promise.all([
      Upload.find({ feedbackId: { $in: feedbacks.map((f) => f._id) }, deletedAt: null }).sort({
        createdAt: 1,
        _id: 1,
      }),
      peopleById(feedbacks.map((f) => f.authorId)),
      meetingIds.length ? Meeting.find({ _id: { $in: meetingIds } }) : Promise.resolve([]),
    ]);
    const byFeedback = new Map<string, UploadDoc[]>();
    for (const upload of uploads) {
      const key = upload.feedbackId.toString();
      byFeedback.set(key, [...(byFeedback.get(key) ?? []), upload]);
    }
    return {
      people,
      meetings: new Map(meetings.map((m) => [m.id, { id: m.id, title: m.title, date: m.date }])),
      uploads: byFeedback,
    };
  }

  async function toDto(
    feedback: FeedbackDoc,
    access: ProjectAccess,
    user: UserDoc,
  ): Promise<FeedbackDto> {
    return toFeedbackDto(feedback, viewerOf(access, user), await lookupsFor([feedback]), signUrl);
  }

  /** The batch if this person may see it; anyone else gets 404, as for other projects. */
  async function findVisible(
    access: ProjectAccess,
    user: UserDoc,
    feedbackId: string,
  ): Promise<FeedbackDoc> {
    if (!isObjectIdOrHexString(feedbackId)) throw notFound(FEEDBACK_NOT_FOUND);
    const feedback = await Feedback.findOne({ _id: feedbackId, projectId: access.project._id });
    if (
      !feedback ||
      !canViewFeedback({
        role: access.role,
        isAuthor: feedback.authorId.equals(user._id),
        authorRole: feedback.authorRole,
      })
    ) {
      throw notFound(FEEDBACK_NOT_FOUND);
    }
    return feedback;
  }

  async function reload(feedback: FeedbackDoc): Promise<FeedbackDoc> {
    return (await Feedback.findById(feedback._id)) ?? feedback;
  }

  /** Drafts are turned into requests (or discarded) by their author only, once processing is done. */
  function assertCanConvert(access: ProjectAccess, user: UserDoc, feedback: FeedbackDoc) {
    if (!canConvertDrafts({ role: access.role, isAuthor: feedback.authorId.equals(user._id) })) {
      throw forbidden('Only the person who sent this feedback can turn its drafts into requests.');
    }
    if (feedback.status !== 'ready') {
      throw conflict('CONFLICT', 'This feedback is still being read. Try again in a moment.');
    }
  }

  function findDraft(feedback: FeedbackDoc, draftId: string) {
    const draft = isObjectIdOrHexString(draftId) ? feedback.drafts.id(draftId) : null;
    if (!draft) throw notFound('Draft not found.');
    return draft;
  }

  async function findUpload(feedback: FeedbackDoc, uploadId: string): Promise<UploadDoc> {
    if (!isObjectIdOrHexString(uploadId)) throw notFound('Screenshot not found.');
    const upload = await Upload.findOne({
      _id: uploadId,
      feedbackId: feedback._id,
      deletedAt: null,
    });
    if (!upload) throw notFound('Screenshot not found.');
    return upload;
  }

  async function validateMeeting(access: ProjectAccess, meetingId: string | undefined) {
    if (!meetingId) return null;
    const exists = await Meeting.exists({ _id: meetingId, projectId: access.project._id });
    if (!exists) {
      throw badRequest('VALIDATION_ERROR', 'That meeting is not in this project.', {
        fieldErrors: { meetingId: 'Choose a meeting from this project.' },
      });
    }
    return new Types.ObjectId(meetingId);
  }

  /** Checks every file's real type and re-encodes it before anything is stored. */
  async function prepareImages(
    files: IncomingFile[],
  ): Promise<(NormalizedImage & { name: string })[]> {
    const images: (NormalizedImage & { name: string })[] = [];
    for (const [index, file] of files.entries()) {
      const name = cleanFileName(file.originalname, index);
      if (file.size > MAX_UPLOAD_BYTES || file.buffer.length > MAX_UPLOAD_BYTES) {
        throw new AppError(413, 'PAYLOAD_TOO_LARGE', `“${name}” is larger than 5 MB.`, {
          fieldErrors: { files: 'Each screenshot must be 5 MB or smaller.' },
        });
      }
      if (!sniffImageType(file.buffer)) {
        throw new AppError(415, 'UNSUPPORTED_FILE', `“${name}” is not a PNG, JPEG or WebP image.`, {
          fieldErrors: { files: 'Only PNG, JPEG and WebP screenshots are accepted.' },
        });
      }
      try {
        images.push({ name, ...(await normalizeImage(file.buffer)) });
      } catch {
        throw new AppError(415, 'UNSUPPORTED_FILE', `“${name}” could not be read as an image.`, {
          fieldErrors: { files: 'This image looks damaged. Try saving it again.' },
        });
      }
    }
    return images;
  }

  return {
    /** Project managers see every batch; the client owner also sees the client side's; others their own. */
    async list(access: ProjectAccess, user: UserDoc): Promise<FeedbackSummaryDto[]> {
      const filter: QueryFilter<IFeedback> = { projectId: access.project._id };
      if (!can(access.role, 'feedback.viewAll')) {
        filter.$or = [
          { authorId: user._id },
          ...(can(access.role, 'feedback.viewClient')
            ? [{ authorRole: { $in: [...CLIENT_ROLES] } }]
            : []),
        ];
      }
      const feedbacks = await Feedback.find(filter).sort({ createdAt: -1 }).limit(100);
      const lookups = await lookupsFor(feedbacks);
      return feedbacks.map((f) => toFeedbackSummaryDto(f, viewerOf(access, user), lookups));
    },

    async get(access: ProjectAccess, user: UserDoc, feedbackId: string): Promise<FeedbackDto> {
      return toDto(await findVisible(access, user, feedbackId), access, user);
    },

    async submit(
      access: ProjectAccess,
      user: UserDoc,
      input: SubmitFeedbackInput,
      files: IncomingFile[],
      meta: RequestMeta,
    ): Promise<FeedbackDto> {
      if (!can(access.role, 'feedback.submit')) {
        throw forbidden('Your role in this project can’t send feedback.');
      }
      if (files.length > MAX_UPLOADS_PER_FEEDBACK) {
        throw badRequest('TOO_MANY_FILES', `Attach up to ${MAX_UPLOADS_PER_FEEDBACK} screenshots.`);
      }
      if (files.length === 0 && input.notes.length < 3) {
        const message = 'Write a few words or attach a screenshot.';
        throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { notes: message } });
      }
      // Each batch may call the AI provider, so a project gets a fair hourly share.
      const recent = await Feedback.countDocuments({
        projectId: access.project._id,
        createdAt: { $gte: new Date(Date.now() - ONE_HOUR) },
      });
      if (recent >= env.AI_FEEDBACK_PER_HOUR) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          'This project has received a lot of feedback in the last hour. Please try again a little later.',
          { retryAfterSeconds: 600 },
        );
      }
      const meetingId = await validateMeeting(access, input.meetingId);
      const images = await prepareImages(files);
      const redaction = redactFinancialDetails(input.notes);

      const feedback = new Feedback({
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        meetingId,
        authorId: user._id,
        authorRole: access.role,
        notes: redaction.text,
        redactions: redaction.count,
        status: 'queued',
      });
      const storedKeys: string[] = [];
      try {
        const uploads: Partial<IUpload>[] = [];
        for (const image of images) {
          const storageKey = await store.put({
            data: image.data,
            mimeType: image.mimeType,
            folder: access.project.id,
          });
          storedKeys.push(storageKey);
          uploads.push({
            projectId: access.project._id,
            workspaceId: access.project.workspaceId,
            feedbackId: feedback._id,
            uploadedBy: user._id,
            name: image.name,
            storage: store.driver,
            storageKey,
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            bytes: image.bytes,
          });
        }
        await withTransaction(async (session) => {
          await feedback.save({ session });
          if (uploads.length) await Upload.insertMany(uploads, { session });
          await recordAudit(
            {
              actorId: user._id,
              actorRole: access.role,
              action: 'feedback.submitted',
              targetType: 'feedback',
              targetId: feedback._id,
              targetLabel: 'Feedback',
              projectId: access.project._id,
              workspaceId: access.project.workspaceId,
              teamOnly: !isClientRole(access.role),
              // Never the notes themselves: the audit log holds no private text.
              after: {
                screenshots: uploads.length,
                notesLength: feedback.notes.length,
                redactions: redaction.count,
              },
              meta,
            },
            session,
          );
        });
      } catch (error) {
        await Promise.allSettled(storedKeys.map((key) => store.remove(key)));
        throw error;
      }

      try {
        await queue.enqueue('feedback.process', { feedbackId: feedback.id });
      } catch (error) {
        logger.error({ err: error }, 'Could not queue feedback processing');
        await Feedback.updateOne(
          { _id: feedback._id },
          { $set: { status: 'failed', processedAt: new Date() } },
        );
      }
      publish(feedback);
      return toDto(await reload(feedback), access, user);
    },

    /**
     * Turns one draft into a request with the author's edits. The normal request rules apply
     * (a client member's request still needs the client owner's confirmation). Only a project
     * manager's priority is used as the real priority; anyone else's becomes a suggestion.
     */
    async createFromDraft(
      access: ProjectAccess,
      user: UserDoc,
      feedbackId: string,
      draftId: string,
      input: CreateFromDraftInput,
      meta: RequestMeta,
    ): Promise<{ request: RequestDto; feedback: FeedbackDto }> {
      const feedback = await findVisible(access, user, feedbackId);
      assertCanConvert(access, user, feedback);
      const draft = findDraft(feedback, draftId);
      if (draft.status !== 'pending') {
        throw conflict(
          'DRAFT_ALREADY_HANDLED',
          draft.status === 'created'
            ? `This draft is already ${draft.requestKey ?? 'a request'}.`
            : 'This draft was discarded. Restore it first.',
        );
      }
      const setsPriority = can(access.role, 'request.setPriority');
      const priority = input.priority ?? draft.priority;
      const createInput: CreateRequestInput = {
        title: input.title,
        description: input.description ?? '',
        type: input.type,
        doneWhen: input.doneWhen ?? [],
        meetingId:
          input.meetingId !== undefined
            ? input.meetingId
            : (feedback.meetingId?.toString() ?? null),
        ...(setsPriority ? { priority } : {}),
      };
      const request = await requests.create(access, user, createInput, meta, {
        suggestedPriority: setsPriority ? null : priority,
        feedbackId: feedback._id,
        onCreate: async (created, session) => {
          const result = await Feedback.updateOne(
            { _id: feedback._id, drafts: { $elemMatch: { _id: draft._id, status: 'pending' } } },
            {
              $set: {
                'drafts.$.status': 'created',
                'drafts.$.requestId': created._id,
                'drafts.$.requestKey': created.key,
                'drafts.$.title': created.title,
                'drafts.$.description': created.description,
                'drafts.$.type': created.type,
                'drafts.$.priority': priority,
                'drafts.$.doneWhen': [...created.doneWhen],
              },
            },
            { session },
          );
          // Two tabs creating the same draft: the second one rolls back here.
          if (result.modifiedCount !== 1) {
            throw conflict('DRAFT_ALREADY_HANDLED', 'This draft was already handled. Refresh.');
          }
        },
      });
      const updated = await reload(feedback);
      publish(updated);
      return { request, feedback: await toDto(updated, access, user) };
    },

    async setDraftDiscarded(
      access: ProjectAccess,
      user: UserDoc,
      feedbackId: string,
      draftId: string,
      discarded: boolean,
    ): Promise<FeedbackDto> {
      const feedback = await findVisible(access, user, feedbackId);
      assertCanConvert(access, user, feedback);
      const draft = findDraft(feedback, draftId);
      const result = await Feedback.updateOne(
        {
          _id: feedback._id,
          drafts: {
            $elemMatch: { _id: draft._id, status: discarded ? 'pending' : 'discarded' },
          },
        },
        { $set: { 'drafts.$.status': discarded ? 'discarded' : 'pending' } },
      );
      if (result.modifiedCount !== 1) {
        throw conflict('DRAFT_ALREADY_HANDLED', 'This draft was already handled. Refresh.');
      }
      const updated = await reload(feedback);
      publish(updated);
      return toDto(updated, access, user);
    },

    /** The author or a project manager removes a screenshot; its bytes are deleted from storage. */
    async deleteUpload(
      access: ProjectAccess,
      user: UserDoc,
      feedbackId: string,
      uploadId: string,
      meta: RequestMeta,
    ): Promise<FeedbackDto> {
      const feedback = await findVisible(access, user, feedbackId);
      if (!canDeleteFeedback({ role: access.role, isAuthor: feedback.authorId.equals(user._id) })) {
        throw forbidden('Only the author or a project manager can remove screenshots.');
      }
      const upload = await findUpload(feedback, uploadId);
      await Upload.updateOne(
        { _id: upload._id },
        { $set: { deletedAt: new Date(), deletedBy: user._id, ocrText: null } },
      );
      await store
        .remove(upload.storageKey)
        .catch((error: unknown) => logger.error({ err: error }, 'Could not delete a stored file'));
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'upload.deleted',
        targetType: 'upload',
        targetId: upload._id,
        targetLabel: upload.name,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        teamOnly: upload.flaggedSensitive || !isClientRole(feedback.authorRole),
        after: { held: upload.flaggedSensitive },
        meta,
      });
      publish(feedback);
      return toDto(await reload(feedback), access, user);
    },

    /** A project manager decides a held-back screenshot is fine to show (a false alarm). */
    async releaseUpload(
      access: ProjectAccess,
      user: UserDoc,
      feedbackId: string,
      uploadId: string,
      meta: RequestMeta,
    ): Promise<FeedbackDto> {
      if (!can(access.role, 'feedback.moderate')) {
        throw forbidden('Only a project manager can release a held-back screenshot.');
      }
      const feedback = await findVisible(access, user, feedbackId);
      const upload = await findUpload(feedback, uploadId);
      if (!upload.flaggedSensitive) return toDto(feedback, access, user);
      await Upload.updateOne(
        { _id: upload._id },
        { $set: { flaggedSensitive: false, releasedBy: user._id, releasedAt: new Date() } },
      );
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'upload.released',
        targetType: 'upload',
        targetId: upload._id,
        targetLabel: upload.name,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        teamOnly: true,
        before: { reasons: upload.sensitiveReasons },
        meta,
      });
      publish(feedback);
      return toDto(await reload(feedback), access, user);
    },

    /**
     * Deletes the whole batch: notes, drafts and every screenshot (from storage too). Requests
     * already created from it stay; they just lose the link back.
     */
    async remove(
      access: ProjectAccess,
      user: UserDoc,
      feedbackId: string,
      meta: RequestMeta,
    ): Promise<void> {
      const feedback = await findVisible(access, user, feedbackId);
      if (!canDeleteFeedback({ role: access.role, isAuthor: feedback.authorId.equals(user._id) })) {
        throw forbidden('Only the author or a project manager can delete this feedback.');
      }
      const uploads = await Upload.find({ feedbackId: feedback._id, deletedAt: null });
      await withTransaction(async (session) => {
        await Upload.deleteMany({ feedbackId: feedback._id }, { session });
        await Feedback.deleteOne({ _id: feedback._id }, { session });
        await WorkRequest.updateMany(
          { feedbackId: feedback._id },
          { $set: { feedbackId: null } },
          { session },
        );
        await recordAudit(
          {
            actorId: user._id,
            actorRole: access.role,
            action: 'feedback.deleted',
            targetType: 'feedback',
            targetId: feedback._id,
            targetLabel: 'Feedback',
            projectId: access.project._id,
            workspaceId: access.project.workspaceId,
            teamOnly: !isClientRole(feedback.authorRole),
            before: { screenshots: uploads.length, drafts: feedback.drafts.length },
            meta,
          },
          session,
        );
      });
      const results = await Promise.allSettled(uploads.map((u) => store.remove(u.storageKey)));
      for (const result of results) {
        if (result.status === 'rejected') {
          logger.error({ err: result.reason as unknown }, 'Could not delete a stored file');
        }
      }
      publish(feedback);
    },

    /**
     * Serves a screenshot for a signed link. Unknown, expired, tampered or deleted links are 404;
     * a held-back file opens only with a link issued to a project manager.
     */
    async readFile(
      uploadId: string,
      query: { exp: unknown; s: unknown; sig: unknown },
    ): Promise<{ data: Buffer; mimeType: string } | null> {
      if (!isObjectIdOrHexString(uploadId)) return null;
      const scope = verifyFileSignature({ uploadId, ...query }, env.JWT_ACCESS_SECRET);
      if (!scope) return null;
      const upload = await Upload.findOne({ _id: uploadId, deletedAt: null });
      if (!upload || (upload.flaggedSensitive && scope !== 'held')) return null;
      const data = await store.get(upload.storageKey);
      return data ? { data, mimeType: upload.mimeType } : null;
    },
  };
}

export type FeedbackService = ReturnType<typeof createFeedbackService>;
