import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import { WORKSPACE_ROLES, type WorkspaceRole } from '@teevrakarya/shared';

/** One agency account. */
export interface IWorkspace {
  name: string;
  ownerId: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceSchema = new Schema<IWorkspace>(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    ownerId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: true },
);

export type WorkspaceDoc = HydratedDocument<IWorkspace>;
export const Workspace = model<IWorkspace>('Workspace', workspaceSchema);

export interface IWorkspaceMembership {
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

const workspaceMembershipSchema = new Schema<IWorkspaceMembership>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: WORKSPACE_ROLES, required: true },
  },
  { timestamps: true },
);

workspaceMembershipSchema.index({ workspaceId: 1, userId: 1 }, { unique: true });

export type WorkspaceMembershipDoc = HydratedDocument<IWorkspaceMembership>;
export const WorkspaceMembership = model<IWorkspaceMembership>(
  'WorkspaceMembership',
  workspaceMembershipSchema,
);
