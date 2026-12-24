import { detectFinancialDocument } from '@teevrakarya/shared';
import type { Logger } from 'pino';
import { Upload, type IUpload } from '../models/feedback.model';
import { Project } from '../models/project.model';
import { Comment, WorkRequest } from '../models/request.model';
import type { Realtime } from '../realtime/types';
import { recordAudit } from '../services/audit';
import { notifyInApp, projectRoleHolders } from '../services/notifications';
import { SYSTEM_META } from '../services/types';
import { toOcrImage } from './images';
import type { TextReader } from './processor';
import type { FileStore } from './storage';

/**
 * The `comment.check_attachments` job: reads each new comment screenshot and holds back anything
 * that looks like an invoice or bank document (project managers only), the same rule as feedback.
 * The text itself is never kept. Without OCR the check is skipped and the files are shown.
 */
export function createAttachmentChecker(deps: {
  store: FileStore;
  reader: TextReader | null;
  realtime: Realtime;
  logger: Logger;
}) {
  const { store, reader, realtime, logger } = deps;

  return async function checkAttachments(commentId: string): Promise<number> {
    const comment = await Comment.findById(commentId);
    if (!comment) return 0;
    const pending = await Upload.find({
      commentId: comment._id,
      kind: 'attachment',
      ocrStatus: 'pending',
      deletedAt: null,
    });
    if (pending.length === 0) return 0;
    const [request, project] = await Promise.all([
      WorkRequest.findById(comment.requestId),
      Project.findById(comment.projectId),
    ]);
    if (!request || !project) return 0;

    let held = 0;
    for (const upload of pending) {
      const set: Partial<IUpload> = { ocrText: null };
      if (!reader) {
        set.ocrStatus = 'skipped';
      } else {
        try {
          const bytes = await store.get(upload.storageKey);
          const text = bytes ? await reader.read(await toOcrImage(bytes)) : '';
          const check = detectFinancialDocument(text);
          set.ocrStatus = 'done';
          if (check.flagged) {
            set.flaggedSensitive = true;
            set.sensitiveReasons = check.reasons;
          }
        } catch (error) {
          // Unreadable images are shown: they were already decoded and re-encoded on upload.
          logger.warn({ err: error, uploadId: upload.id }, 'Could not read a comment screenshot');
          set.ocrStatus = 'failed';
        }
      }
      const saved = await Upload.findOneAndUpdate(
        { _id: upload._id, deletedAt: null },
        { $set: set },
        { returnDocument: 'after' },
      );
      if (saved?.flaggedSensitive) {
        held += 1;
        await recordAudit({
          actorId: null,
          action: 'upload.flagged',
          targetType: 'upload',
          targetId: saved._id,
          targetLabel: request.key,
          projectId: project._id,
          workspaceId: project.workspaceId,
          teamOnly: true,
          after: { reasons: saved.sensitiveReasons, comment: true },
          meta: SYSTEM_META,
        });
      }
    }

    const audience = comment.visibility === 'team' || request.internal ? 'team' : 'all';
    realtime.toProject(project.id, audience, 'comment.changed', {
      projectId: project.id,
      key: request.key,
    });
    if (held > 0) {
      const managers = (await projectRoleHolders(project, ['project_manager'])).filter(
        (id) => id !== comment.authorId.toString(),
      );
      await notifyInApp(realtime, {
        project,
        userIds: managers,
        type: 'comment.held_attachment',
        title:
          held === 1
            ? `A screenshot on ${request.key} was held back for you to check`
            : `${held} screenshots on ${request.key} were held back for you to check`,
        body: 'It looks like an invoice or bank document, so only project managers can see it. Remove the comment if it should not be here.',
        url: `/app/projects/${project.id}/board?request=${encodeURIComponent(request.key)}`,
      });
    }
    return held;
  };
}

export type CheckAttachments = ReturnType<typeof createAttachmentChecker>;
