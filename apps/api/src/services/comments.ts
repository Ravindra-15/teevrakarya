import {
  ATTACH_WINDOW_MINUTES,
  MAX_COMMENT_ATTACHMENTS,
  PROJECT_ROLES,
  can,
  canReadComment,
  canViewRequest,
  canWriteComment,
  type AttachmentDto,
  type CommentDto,
  type CreateCommentInput,
  type ProjectRole,
  type UpdateCommentInput,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString, type Types } from 'mongoose';
import type { Logger } from 'pino';
import { signFileUrl } from '../intake/signed-urls';
import type { FileStore } from '../intake/storage';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { Upload, type IUpload, type UploadDoc } from '../models/feedback.model';
import { Comment, type CommentDoc, type RequestDoc } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import type { JobQueue } from '../queue/types';
import { toCommentDto } from '../request-serializers';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import { prepareImages, type IncomingFile } from './feedback';
import { projectRoleHolders, type NotificationService } from './notifications';
import { findRequest, peopleById, viewerOf } from './requests';
import type { RequestMeta } from './types';

/**
 * Screenshots on a comment, as one viewer may see them. Held-back files (they looked like an
 * invoice or bank document) open for project managers only; files still being checked open only
 * for the person who added them and project managers.
 */
export function attachmentDtos(
  uploads: UploadDoc[],
  viewer: { userId: string; role: ProjectRole },
  secret: string,
): AttachmentDto[] {
  const manager = can(viewer.role, 'comment.moderate');
  return uploads.map((upload) => {
    const status = upload.flaggedSensitive
      ? 'held'
      : upload.ocrStatus === 'pending'
        ? 'checking'
        : 'ready';
    const mayOpen =
      manager ||
      status === 'ready' ||
      (status === 'checking' && upload.uploadedBy.toString() === viewer.userId);
    return {
      id: upload.id,
      name: upload.name,
      width: upload.width,
      height: upload.height,
      status,
      url: mayOpen ? signFileUrl(upload.id, secret, manager ? 'held' : 'all') : null,
    };
  });
}

/**
 * Comments on a request, with one level of replies, @mentions and screenshots. Team-only comments
 * are filtered in the database query, so they never reach a client's browser. Comment text is
 * never copied into the audit log.
 */
export function createCommentService({
  realtime,
  notifications,
  queue,
  store,
  secret,
  logger,
}: {
  realtime: Realtime;
  notifications: NotificationService;
  queue: JobQueue;
  store: FileStore;
  /** Signs screenshot links (the server secret). */
  secret: string;
  logger: Logger;
}) {
  /** Team-only comments and comments on internal tasks are announced to the team room only. */
  function publish(access: ProjectAccess, request: RequestDoc, comment: CommentDoc) {
    const audience = comment.visibility === 'team' || request.internal ? 'team' : 'all';
    realtime.toProject(access.project.id, audience, 'comment.changed', {
      projectId: access.project.id,
      key: request.key,
    });
  }

  async function findComment(
    access: ProjectAccess,
    request: RequestDoc,
    commentId: string,
  ): Promise<CommentDoc> {
    if (!isObjectIdOrHexString(commentId)) throw notFound('Comment not found.');
    const comment = await Comment.findOne({ _id: commentId, requestId: request._id });
    if (!comment || !canReadComment(access.role, comment.visibility))
      throw notFound('Comment not found.');
    return comment;
  }

  function audit(
    access: ProjectAccess,
    request: RequestDoc,
    comment: CommentDoc,
    actorId: UserDoc['_id'],
    action: string,
    meta: RequestMeta,
    after: Record<string, unknown> = {},
  ) {
    return recordAudit({
      actorId,
      actorRole: access.role,
      action,
      targetType: 'comment',
      targetId: comment._id,
      targetLabel: request.key,
      projectId: access.project._id,
      workspaceId: access.project.workspaceId,
      teamOnly: comment.visibility === 'team' || request.internal,
      after: { visibility: comment.visibility, ...after },
      meta,
    });
  }

  async function attachmentsFor(commentIds: Types.ObjectId[]): Promise<Map<string, UploadDoc[]>> {
    const uploads = commentIds.length
      ? await Upload.find({
          commentId: { $in: commentIds },
          kind: 'attachment',
          deletedAt: null,
        }).sort({ createdAt: 1, _id: 1 })
      : [];
    const byComment = new Map<string, UploadDoc[]>();
    for (const upload of uploads) {
      const key = upload.commentId?.toString() ?? '';
      byComment.set(key, [...(byComment.get(key) ?? []), upload]);
    }
    return byComment;
  }

  async function toDtos(
    access: ProjectAccess,
    user: UserDoc,
    comments: CommentDoc[],
  ): Promise<CommentDto[]> {
    const [people, attachments] = await Promise.all([
      peopleById(comments.flatMap((c) => [c.authorId, ...c.mentionIds])),
      attachmentsFor(comments.map((c) => c._id)),
    ]);
    const viewer = viewerOf(access, user.id);
    return comments.map((comment) =>
      toCommentDto(
        comment,
        viewer,
        people,
        attachmentDtos(attachments.get(comment.id) ?? [], viewer, secret),
      ),
    );
  }

  /**
   * Mentions keep only people in the project who may read this comment. Anyone else is dropped
   * without a word, so a mention never reveals who is (or is not) in the project.
   */
  async function allowedMentions(
    access: ProjectAccess,
    request: RequestDoc,
    visibility: CommentDoc['visibility'],
    ids: string[],
    authorId: string,
  ): Promise<string[]> {
    if (ids.length === 0) return [];
    const roles = PROJECT_ROLES.filter(
      (role) => canReadComment(role, visibility) && canViewRequest(role, request.internal),
    );
    const readers = new Set(await projectRoleHolders(access.project, roles));
    return ids.filter((id) => id !== authorId && readers.has(id));
  }

  async function removeFiles(uploads: UploadDoc[], user: UserDoc) {
    if (uploads.length === 0) return;
    await Upload.updateMany(
      { _id: { $in: uploads.map((u) => u._id) } },
      { $set: { deletedAt: new Date(), deletedBy: user._id } },
    );
    for (const upload of uploads) {
      await store.remove(upload.storageKey).catch((error: unknown) => {
        logger.warn({ err: error, uploadId: upload.id }, 'Could not remove a stored screenshot');
      });
    }
  }

  return {
    async list(access: ProjectAccess, user: UserDoc, key: string): Promise<CommentDto[]> {
      const request = await findRequest(access, key);
      const comments = await Comment.find({
        requestId: request._id,
        ...(canReadComment(access.role, 'team') ? {} : { visibility: 'shared' }),
      })
        .sort({ createdAt: 1 })
        .limit(500);
      return toDtos(access, user, comments);
    },

    async create(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: CreateCommentInput,
      meta: RequestMeta,
    ): Promise<CommentDto> {
      const request = await findRequest(access, key);
      let parent: CommentDoc | null = null;
      if (input.parentId) {
        parent = await findComment(access, request, input.parentId);
        if (parent.deletedAt) throw notFound('Comment not found.');
        if (parent.parentId) {
          throw badRequest('VALIDATION_ERROR', 'Reply to the first comment of the thread.');
        }
        if (parent.visibility !== input.visibility) {
          throw badRequest(
            'VALIDATION_ERROR',
            'A reply keeps the visibility of the comment it answers.',
          );
        }
      }
      if (!canWriteComment(access.role, input.visibility, request.internal)) {
        throw forbidden(
          input.visibility === 'team'
            ? 'Team-only comments are for the team.'
            : 'You can’t comment on this request.',
        );
      }
      const mentionIds = await allowedMentions(
        access,
        request,
        input.visibility,
        input.mentions ?? [],
        user.id,
      );
      const comment = await Comment.create({
        projectId: request.projectId,
        requestId: request._id,
        authorId: user._id,
        authorRole: access.role,
        parentId: parent?._id ?? null,
        body: input.body,
        visibility: input.visibility,
        mentionIds,
      });
      await audit(access, request, comment, user._id, 'comment.created', meta, {
        ...(parent ? { reply: true } : {}),
        ...(mentionIds.length ? { mentions: mentionIds.length } : {}),
      });
      publish(access, request, comment);
      await notifications.commentMentioned(access, request, comment, user, mentionIds);
      await notifications.commentAdded(access, request, comment, user, mentionIds);
      const [dto] = await toDtos(access, user, [comment]);
      if (!dto) throw notFound('Comment not found.');
      return dto;
    },

    /**
     * Adds screenshots to your own comment, within an hour of writing it. They go through the
     * same checks as feedback screenshots, and stay with you and project managers until the
     * worker has checked they are not invoices or bank documents.
     */
    async attach(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      commentId: string,
      files: IncomingFile[],
      meta: RequestMeta,
    ): Promise<CommentDto> {
      const request = await findRequest(access, key);
      const comment = await findComment(access, request, commentId);
      if (comment.deletedAt) throw notFound('Comment not found.');
      if (!comment.authorId.equals(user._id)) {
        throw forbidden('You can add screenshots only to your own comments.');
      }
      if (Date.now() - comment.createdAt.getTime() > ATTACH_WINDOW_MINUTES * 60_000) {
        throw badRequest(
          'ATTACH_WINDOW_CLOSED',
          'Screenshots can be added within an hour of writing the comment. Write a new comment instead.',
        );
      }
      if (files.length === 0) {
        const message = 'Choose at least one screenshot.';
        throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { files: message } });
      }
      const existing = await Upload.countDocuments({
        commentId: comment._id,
        kind: 'attachment',
        deletedAt: null,
      });
      if (existing + files.length > MAX_COMMENT_ATTACHMENTS) {
        throw badRequest(
          'TOO_MANY_FILES',
          `A comment can have up to ${MAX_COMMENT_ATTACHMENTS} screenshots.`,
        );
      }
      const images = await prepareImages(files);
      const stored: string[] = [];
      try {
        const uploads: Partial<IUpload>[] = [];
        for (const image of images) {
          const storageKey = await store.put({
            data: image.data,
            mimeType: image.mimeType,
            folder: access.project.id,
          });
          stored.push(storageKey);
          uploads.push({
            projectId: access.project._id,
            workspaceId: access.project.workspaceId,
            feedbackId: null,
            commentId: comment._id,
            uploadedBy: user._id,
            kind: 'attachment',
            name: image.name,
            storage: store.driver,
            storageKey,
            mimeType: image.mimeType,
            width: image.width,
            height: image.height,
            bytes: image.bytes,
            ocrStatus: 'pending',
          });
        }
        await Upload.insertMany(uploads);
      } catch (error) {
        for (const storageKey of stored) await store.remove(storageKey).catch(() => undefined);
        throw error;
      }
      await audit(access, request, comment, user._id, 'comment.screenshots_added', meta, {
        count: images.length,
      });
      await queue.enqueue('comment.check_attachments', { commentId: comment.id });
      publish(access, request, comment);
      const [dto] = await toDtos(access, user, [comment]);
      if (!dto) throw notFound('Comment not found.');
      return dto;
    },

    /** A project manager releases a screenshot held back by mistake (it is not financial). */
    async releaseAttachment(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      commentId: string,
      uploadId: string,
      meta: RequestMeta,
    ): Promise<CommentDto> {
      if (!can(access.role, 'comment.moderate')) {
        throw forbidden('Only project managers can release a held-back screenshot.');
      }
      const request = await findRequest(access, key);
      const comment = await findComment(access, request, commentId);
      if (!isObjectIdOrHexString(uploadId)) throw notFound('Screenshot not found.');
      const upload = await Upload.findOneAndUpdate(
        {
          _id: uploadId,
          commentId: comment._id,
          kind: 'attachment',
          deletedAt: null,
          flaggedSensitive: true,
        },
        { $set: { flaggedSensitive: false, releasedBy: user._id, releasedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!upload) throw notFound('Screenshot not found.');
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'upload.released',
        targetType: 'upload',
        targetId: upload._id,
        targetLabel: request.key,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        teamOnly: true,
        meta,
      });
      publish(access, request, comment);
      const [dto] = await toDtos(access, user, [comment]);
      if (!dto) throw notFound('Comment not found.');
      return dto;
    },

    async update(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      commentId: string,
      input: UpdateCommentInput,
      meta: RequestMeta,
    ): Promise<CommentDto> {
      const request = await findRequest(access, key);
      const comment = await findComment(access, request, commentId);
      if (comment.deletedAt) throw notFound('Comment not found.');
      if (!comment.authorId.equals(user._id))
        throw forbidden('You can only edit your own comments.');
      comment.body = input.body;
      comment.editedAt = new Date();
      await comment.save();
      await audit(access, request, comment, user._id, 'comment.edited', meta);
      publish(access, request, comment);
      const [dto] = await toDtos(access, user, [comment]);
      if (!dto) throw notFound('Comment not found.');
      return dto;
    },

    /**
     * Authors remove their own comments; project managers can remove any. The text is erased and
     * its screenshots are deleted, so their links stop working at once.
     */
    async remove(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      commentId: string,
      meta: RequestMeta,
    ): Promise<void> {
      const request = await findRequest(access, key);
      const comment = await findComment(access, request, commentId);
      if (comment.deletedAt) return;
      if (!comment.authorId.equals(user._id) && !can(access.role, 'comment.moderate')) {
        throw forbidden('You can only remove your own comments.');
      }
      comment.body = '';
      comment.mentionIds = [];
      comment.deletedAt = new Date();
      comment.deletedBy = user._id;
      await comment.save();
      await removeFiles((await attachmentsFor([comment._id])).get(comment.id) ?? [], user);
      await audit(access, request, comment, user._id, 'comment.removed', meta);
      publish(access, request, comment);
    },
  };
}

export type CommentService = ReturnType<typeof createCommentService>;
