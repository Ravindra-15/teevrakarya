import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { PROJECT_ROLES, type ProjectRole } from '@teevrakarya/shared';

/** Invite links are single-use, expire after 7 days and only work for the invited email. */
export interface IInvite {
  workspaceId: Types.ObjectId;
  projectId: Types.ObjectId;
  email: string;
  role: ProjectRole;
  tokenHash: string;
  invitedBy: Types.ObjectId;
  expiresAt: Date;
  usedAt: Date | null;
  usedBy: Types.ObjectId | null;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const inviteSchema = new Schema<IInvite>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    role: { type: String, enum: PROJECT_ROLES, required: true },
    tokenHash: { type: String, required: true, unique: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    usedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

inviteSchema.index({ projectId: 1, email: 1 });
inviteSchema.index({ invitedBy: 1 });

export type InviteDoc = HydratedDocument<IInvite>;
export const Invite = model<IInvite>('Invite', inviteSchema);
