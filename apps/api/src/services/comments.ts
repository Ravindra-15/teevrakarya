import {
  can,
  canReadComment,
  canWriteComment,
  type CommentDto,
  type CreateCommentInput,
  type UpdateCommentInput,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import { forbidden, notFound } from '../lib/errors';
import { Comment, type CommentDoc, type RequestDoc } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import { toCommentDto } from '../request-serializers';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import type { NotificationService } from './notifications';
import { findRequest, peopleById, viewerOf } from './requests';
import type { RequestMeta } from './types';

/**
 * Comments on a request. Team-only comments are filtered in the database query, so they never
 * reach a client's browser. Comment text is never copied into the audit log.
 */
export function createCommentService({
  realtime,
  notifications,
}: {
  realtime: Realtime;
  notifications: NotificationService;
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
      after: { visibility: comment.visibility },
      meta,
    });
  }

  async function toDto(
    access: ProjectAccess,
    user: UserDoc,
    comment: CommentDoc,
  ): Promise<CommentDto> {
    return toCommentDto(comment, viewerOf(access, user.id), await peopleById([comment.authorId]));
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
      const people = await peopleById(comments.map((c) => c.authorId));
      return comments.map((comment) => toCommentDto(comment, viewerOf(access, user.id), people));
    },

    async create(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: CreateCommentInput,
      meta: RequestMeta,
    ): Promise<CommentDto> {
      const request = await findRequest(access, key);
      if (!canWriteComment(access.role, input.visibility, request.internal)) {
        throw forbidden(
          input.visibility === 'team'
            ? 'Team-only comments are for the team.'
            : 'You can’t comment on this request.',
        );
      }
      const comment = await Comment.create({
        projectId: request.projectId,
        requestId: request._id,
        authorId: user._id,
        authorRole: access.role,
        body: input.body,
        visibility: input.visibility,
      });
      await audit(access, request, comment, user._id, 'comment.created', meta);
      publish(access, request, comment);
      await notifications.commentAdded(access, request, comment, user);
      return toDto(access, user, comment);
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
      return toDto(access, user, comment);
    },

    /** Authors remove their own comments; project managers can remove any. The text is erased. */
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
      comment.deletedAt = new Date();
      comment.deletedBy = user._id;
      await comment.save();
      await audit(access, request, comment, user._id, 'comment.removed', meta);
      publish(access, request, comment);
    },
  };
}

export type CommentService = ReturnType<typeof createCommentService>;
