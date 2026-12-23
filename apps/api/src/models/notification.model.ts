import { NOTIFICATION_TYPES, type NotificationType } from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

/** In-app notifications. Removed automatically after 180 days. */
export interface INotification {
  userId: Types.ObjectId;
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  requestKey: string | null;
  /** In-app path to open. */
  url: string;
  actorId: Types.ObjectId | null;
  readAt: Date | null;
  createdAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, default: '', maxlength: 400 },
    requestKey: { type: String, default: null },
    url: { type: String, required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.index({ userId: 1, readAt: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 24 * 60 * 60 });

export type NotificationDoc = HydratedDocument<INotification>;
export const Notification = model<INotification>('Notification', notificationSchema);
