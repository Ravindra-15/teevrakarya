import { Schema, model, type HydratedDocument, type Types } from 'mongoose';
import {
  BUDGET_STATUSES,
  PROJECT_ROLES,
  REQUEST_KEY_PREFIX,
  type BudgetStatus,
  type ProjectRole,
} from '@teevrakarya/shared';

export interface IProject {
  workspaceId: Types.ObjectId;
  name: string;
  description: string;
  /** Requests are numbered TK-1, TK-2, ... per project. */
  keyPrefix: string;
  counter: number;
  /** Commercial: only project managers and client owners ever receive this. */
  budgetStatus: BudgetStatus | null;
  createdBy: Types.ObjectId;
  /** Projects are archived, never hard-deleted while people use them. */
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const projectSchema = new Schema<IProject>(
  {
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', trim: true, maxlength: 500 },
    keyPrefix: { type: String, required: true, default: REQUEST_KEY_PREFIX },
    counter: { type: Number, default: 0 },
    budgetStatus: { type: String, enum: [...BUDGET_STATUSES, null], default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    archivedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type ProjectDoc = HydratedDocument<IProject>;
export const Project = model<IProject>('Project', projectSchema);

export interface IProjectMembership {
  projectId: Types.ObjectId;
  /** Copied from the project so leaving a workspace can drop all its project roles at once. */
  workspaceId: Types.ObjectId;
  userId: Types.ObjectId;
  role: ProjectRole;
  /** Optional: limit a developer to some repositories (used from Phase 5). */
  repoIds: Types.ObjectId[];
  addedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const projectMembershipSchema = new Schema<IProjectMembership>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    role: { type: String, enum: PROJECT_ROLES, required: true },
    repoIds: { type: [Schema.Types.ObjectId], default: [] },
    addedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

projectMembershipSchema.index({ projectId: 1, userId: 1 }, { unique: true });
projectMembershipSchema.index({ workspaceId: 1, userId: 1 });

export type ProjectMembershipDoc = HydratedDocument<IProjectMembership>;
export const ProjectMembership = model<IProjectMembership>(
  'ProjectMembership',
  projectMembershipSchema,
);
