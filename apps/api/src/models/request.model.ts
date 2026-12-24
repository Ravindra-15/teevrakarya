import {
  COMMENT_VISIBILITIES,
  PROJECT_ROLES,
  REQUEST_PRIORITIES,
  REQUEST_STATUSES,
  REQUEST_TYPES,
  type CommentVisibility,
  type ProjectRole,
  type RequestPriority,
  type RequestStatus,
  type RequestType,
} from '@teevrakarya/shared';
import { Schema, model, type HydratedDocument, type Types } from 'mongoose';

export interface IEstimate {
  hours: number | null;
  amountInr: number | null;
}

/** One unit of work, numbered per project (TK-1, TK-2, ...). Archived, never deleted. */
export interface IRequest {
  projectId: Types.ObjectId;
  workspaceId: Types.ObjectId;
  number: number;
  key: string;
  title: string;
  description: string;
  type: RequestType;
  priority: RequestPriority;
  status: RequestStatus;
  /** Team-only task: never sent to clients. */
  internal: boolean;
  assigneeIds: Types.ObjectId[];
  /** Calendar date, YYYY-MM-DD (no timezone). */
  dueDate: string | null;
  meetingId: Types.ObjectId | null;
  createdBy: Types.ObjectId;
  createdByRole: ProjectRole;
  confirmedAt: Date | null;
  confirmedBy: Types.ObjectId | null;
  approvedAt: Date | null;
  approvedBy: Types.ObjectId | null;
  doneAt: Date | null;
  acceptedAt: Date | null;
  reopenCount: number;
  /** Checks a tester can verify ("done when ..."). */
  doneWhen: string[];
  /** Priority suggested by the client or AI when the request came from feedback. */
  suggestedPriority: RequestPriority | null;
  feedbackId: Types.ObjectId | null;
  /** Repositories a lead added as needed (code linked in other repositories counts too). */
  repoIds: Types.ObjectId[];
  /** Repositories a lead marked as not needed for this request. */
  reposNotNeeded: Types.ObjectId[];
  /** Vector for AI matching and the assistant; loaded only on request (select: false). */
  embedding?: number[];
  embeddingModel: string | null;
  embeddingHash: string | null;
  /** Commercial: only the project manager and client owner see these. */
  isPaidChange: boolean;
  estimate: IEstimate | null;
  /** Position inside its column; lower comes first. */
  rank: number;
  /** Optimistic concurrency: every change must name the version it started from. */
  version: number;
  archivedAt: Date | null;
  archivedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const estimateSchema = new Schema<IEstimate>(
  { hours: { type: Number, default: null }, amountInr: { type: Number, default: null } },
  { _id: false },
);

const requestSchema = new Schema<IRequest>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    workspaceId: { type: Schema.Types.ObjectId, ref: 'Workspace', required: true },
    number: { type: Number, required: true },
    key: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    description: { type: String, default: '', maxlength: 10_000 },
    type: { type: String, enum: REQUEST_TYPES, required: true },
    priority: { type: String, enum: REQUEST_PRIORITIES, default: 'medium' },
    status: { type: String, enum: REQUEST_STATUSES, required: true },
    internal: { type: Boolean, default: false },
    assigneeIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    dueDate: { type: String, default: null },
    meetingId: { type: Schema.Types.ObjectId, ref: 'Meeting', default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdByRole: { type: String, enum: PROJECT_ROLES, required: true },
    confirmedAt: { type: Date, default: null },
    confirmedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    doneAt: { type: Date, default: null },
    acceptedAt: { type: Date, default: null },
    reopenCount: { type: Number, default: 0 },
    doneWhen: { type: [String], default: [] },
    suggestedPriority: { type: String, enum: [...REQUEST_PRIORITIES, null], default: null },
    feedbackId: { type: Schema.Types.ObjectId, ref: 'Feedback', default: null },
    repoIds: { type: [Schema.Types.ObjectId], ref: 'Repository', default: [] },
    reposNotNeeded: { type: [Schema.Types.ObjectId], ref: 'Repository', default: [] },
    embedding: { type: [Number], default: undefined, select: false },
    embeddingModel: { type: String, default: null },
    embeddingHash: { type: String, default: null },
    isPaidChange: { type: Boolean, default: false },
    estimate: { type: estimateSchema, default: null },
    rank: { type: Number, required: true },
    version: { type: Number, default: 0 },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

requestSchema.index({ projectId: 1, number: 1 }, { unique: true });
requestSchema.index({ projectId: 1, archivedAt: 1, status: 1, rank: 1 });
requestSchema.index({ projectId: 1, assigneeIds: 1 });
requestSchema.index({ meetingId: 1 });

export type RequestDoc = HydratedDocument<IRequest>;
export const WorkRequest = model<IRequest>('Request', requestSchema);

/** Comments are shared (everyone in the project) or team-only (never sent to clients). */
export interface IComment {
  projectId: Types.ObjectId;
  requestId: Types.ObjectId;
  authorId: Types.ObjectId;
  authorRole: ProjectRole;
  /** Replies point to the top-level comment they answer (one level). */
  parentId: Types.ObjectId | null;
  body: string;
  visibility: CommentVisibility;
  /** Mentioned people who may read the comment (checked when it was written). */
  mentionIds: Types.ObjectId[];
  editedAt: Date | null;
  deletedAt: Date | null;
  deletedBy: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const commentSchema = new Schema<IComment>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    requestId: { type: Schema.Types.ObjectId, ref: 'Request', required: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    authorRole: { type: String, enum: PROJECT_ROLES, required: true },
    parentId: { type: Schema.Types.ObjectId, ref: 'Comment', default: null },
    body: { type: String, default: '', maxlength: 5_000 },
    visibility: { type: String, enum: COMMENT_VISIBILITIES, required: true },
    mentionIds: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
    editedAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
    deletedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

commentSchema.index({ requestId: 1, createdAt: 1 });

export type CommentDoc = HydratedDocument<IComment>;
export const Comment = model<IComment>('Comment', commentSchema);

/** A group of feedback items, e.g. "19 Dec demo". */
export interface IMeeting {
  projectId: Types.ObjectId;
  title: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  createdBy: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

const meetingSchema = new Schema<IMeeting>(
  {
    projectId: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    date: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

meetingSchema.index({ projectId: 1, date: -1 });

export type MeetingDoc = HydratedDocument<IMeeting>;
export const Meeting = model<IMeeting>('Meeting', meetingSchema);
